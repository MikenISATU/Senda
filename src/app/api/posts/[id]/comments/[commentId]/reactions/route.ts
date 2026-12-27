import { after, NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { body, HttpError, notFound, ok, rateLimit, route } from "@/lib/server/http";
import { db } from "@/lib/server/supabase";
import { emojiOf, nextReaction, REACTION_KEYS, type ReactionKey } from "@/lib/reactions";

type Ctx = { params: Promise<{ id: string; commentId: string }> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIGRATION = "supabase/migrations/20261227000013_comment_replies_reactions.sql";

/**
 * React to a comment, or take the reaction back.
 * One reaction per person per comment: the same one again removes it, another one swaps it.
 * The comment has to be on the post named in the address and still there.
 */
export const POST = route(async (req: NextRequest, { params }: Ctx) => {
  const { id, commentId } = await params;
  const c = await requireUser(req);
  if (!UUID.test(id) || !UUID.test(commentId)) throw notFound();
  const b = await body(req, z.object({ reaction: z.enum(REACTION_KEYS) }));

  const [, comment, existing] = await Promise.all([
    rateLimit(`react:${c.profile.id}`, 60, 60),
    db().from("comments").select("id, author_id").eq("id", commentId).eq("post_id", id).eq("status", "active").maybeSingle(),
    db().from("comment_reactions").select("reaction").eq("comment_id", commentId).eq("profile_id", c.profile.id).maybeSingle(),
  ]);
  if (!comment.data) throw notFound();
  if (existing.error) {
    console.warn(`[comments] comment_reactions unavailable (run ${MIGRATION}): ${existing.error.message}`);
    throw new HttpError(503, "Reactions on comments are not switched on yet. Please try again later.", "NOT_CONFIGURED");
  }
  const current = (existing.data?.reaction ?? null) as ReactionKey | null;
  const next = nextReaction(current, b.reaction);
  const saved = await db().from("comment_reactions").upsert({ comment_id: commentId, profile_id: c.profile.id, post_id: id, reaction: next, updated_at: new Date().toISOString() }, { onConflict: "comment_id,profile_id" });
  if (saved.error) throw new HttpError(500, "Your reaction could not be saved. Please try again.", "DB_ERROR");

  // Tell the comment's writer once, the first time this person reacts to it.
  const author = comment.data.author_id as string;
  if (next && !existing.data && author !== c.profile.id) {
    after(async () => {
      const { error } = await db().from("notifications").insert({ profile_id: author, type: "reaction", actor_id: c.profile.id, entity_type: "post", entity_id: id, body: `reacted ${emojiOf(next)} to your comment` });
      if (error) console.error("[comments] could not send the reaction notification:", error.message);
    });
  }
  return ok({ reaction: next });
});
