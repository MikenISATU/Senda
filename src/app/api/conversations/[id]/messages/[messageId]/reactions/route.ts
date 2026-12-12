import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { bad, body, forbidden, HttpError, notFound, ok, rateLimit, route } from "@/lib/server/http";
import { db } from "@/lib/server/supabase";
import { emojiOf, nextReaction, REACTION_KEYS, type ReactionKey } from "@/lib/reactions";

type Ctx = { params: Promise<{ id: string; messageId: string }> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * React to a chat message, or take the reaction back.
 * Only people in the chat can react, and only to a message in that chat.
 * One reaction per person per message: the same one again removes it, another one swaps it.
 */
export const POST = route(async (req: NextRequest, { params }: Ctx) => {
  const { id, messageId } = await params;
  const c = await requireUser(req);
  if (!UUID.test(id) || !UUID.test(messageId)) throw notFound();
  // Membership first, so a stranger learns nothing about the chat or its messages.
  const m = await db().from("conversation_members").select("profile_id").eq("conversation_id", id).eq("profile_id", c.profile.id).maybeSingle();
  if (!m.data) throw forbidden();
  await rateLimit(`react:${c.profile.id}`, 60, 60);
  const b = await body(req, z.object({ reaction: z.enum(REACTION_KEYS) }));

  const msg = await db().from("messages").select("id, sender_id, kind").eq("id", messageId).eq("conversation_id", id).maybeSingle();
  if (!msg.data) throw notFound();
  if (msg.data.kind === "system") throw bad("You can't react to this line.");

  const existing = await db().from("message_reactions").select("reaction").eq("message_id", messageId).eq("profile_id", c.profile.id).maybeSingle();
  if (existing.error) {
    console.warn(`[chat] message_reactions unavailable (run supabase/migrations/20261212000010_reactions.sql): ${existing.error.message}`);
    throw new HttpError(503, "Reactions in chats are not switched on yet. Please try again later.", "NOT_CONFIGURED");
  }
  const current = (existing.data?.reaction ?? null) as ReactionKey | null;
  const next = nextReaction(current, b.reaction);
  const saved = await db().from("message_reactions").upsert({ message_id: messageId, profile_id: c.profile.id, conversation_id: id, reaction: next, updated_at: new Date().toISOString() }, { onConflict: "message_id,profile_id" });
  if (saved.error) throw new HttpError(500, "Your reaction could not be saved. Please try again.", "DB_ERROR");

  // Tell the sender once, the first time this person reacts to this message.
  if (next && !existing.data && msg.data.sender_id && msg.data.sender_id !== c.profile.id) {
    await db().from("notifications").insert({ profile_id: msg.data.sender_id, type: "reaction", actor_id: c.profile.id, entity_type: "conversation", entity_id: id, body: `reacted ${emojiOf(next)} to your message` });
  }
  return ok({ reaction: next });
});
