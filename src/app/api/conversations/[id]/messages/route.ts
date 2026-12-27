import { after, NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { bad, body, forbidden, ok, rateLimit, route } from "@/lib/server/http";
import { db, must, PUBLIC_PROFILE_FIELDS } from "@/lib/server/supabase";
import { countReactions } from "@/lib/reactions";

type Ctx = { params: Promise<{ id: string }> };

async function member(convId: string, profileId: string) {
  const m = await db().from("conversation_members").select("profile_id").eq("conversation_id", convId).eq("profile_id", profileId).maybeSingle();
  if (!m.data) throw forbidden();
}

// The lookups below do not depend on each other, so they are sent to the database together instead of one after another.
// On a server far from the database every extra trip is felt, and this is the request the chat repeats most.
export const GET = route(async (req: NextRequest, { params }: Ctx) => {
  const { id } = await params;
  const c = await requireUser(req);
  const after_ = req.nextUrl.searchParams.get("after");
  let q = db().from("messages").select("id, sender_id, kind, body, created_at").eq("conversation_id", id).order("created_at", { ascending: true }).limit(200);
  if (after_) q = q.gt("created_at", after_);
  // Nothing is returned unless the membership check passes: a failed check rejects the pair.
  const [, found] = await Promise.all([member(id, c.profile.id), q]);
  const msgs = must(found) as { id: string }[];
  const ids = msgs.map((m) => m.id);
  const seen = req.nextUrl.searchParams.get("seen") !== "0";
  const [attRes, reqRes, reactRes, convRes, peopleRes] = await Promise.all([
    ids.length ? db().from("attachments").select("id, message_id, file_name, mime, size_bytes, sha256, is_evidence").in("message_id", ids) : null,
    ids.length ? db().from("payment_requests").select("id, message_id, requester_id, payer_id, asset, amount, note, status, tx_hash").in("message_id", ids) : null,
    ids.length ? db().from("message_reactions").select("message_id, profile_id, reaction").eq("conversation_id", id).not("reaction", "is", null).in("message_id", ids) : null,
    db().from("conversations").select("id, kind, job_id, jobs(title, status)").eq("id", id).single(),
    db().from("conversation_members").select(`profile_id, last_read_at, profile:profiles(${PUBLIC_PROFILE_FIELDS})`).eq("conversation_id", id),
    // Opening the chat marks it read. A refresh made while the chat is not on screen (a hidden tab) sends seen=0 and does not.
    seen ? db().from("conversation_members").update({ last_read_at: new Date().toISOString() }).eq("conversation_id", id).eq("profile_id", c.profile.id) : null,
  ]);
  const atts = attRes ? (must(attRes) as { message_id: string }[]) : [];
  // Payment requests live in a table added by migration 0005. If that migration
  // has not been run yet, chat still works; request cards just do not render.
  let reqs: { message_id: string }[] = [];
  if (reqRes?.error) console.warn(`[chat] payment_requests unavailable (run supabase/migrations/20261025000005_payment_requests.sql): ${reqRes.error.message}`);
  else reqs = (reqRes?.data ?? []) as { message_id: string }[];
  // Reactions live in a table added by migration 0010. Until it is run, chat works without them.
  let reactions: { message_id: string; profile_id: string; reaction: string | null }[] = [];
  if (reactRes?.error) console.warn(`[chat] message_reactions unavailable (run supabase/migrations/20261212000010_reactions.sql): ${reactRes.error.message}`);
  else reactions = (reactRes?.data ?? []) as typeof reactions;
  const conv = must(convRes);
  const people = must(peopleRes) as unknown as { profile_id: string; last_read_at: string | null; profile: unknown }[];
  // When each other person last read this chat, so the sender can see a "seen" check on their messages.
  const reads = people.filter((p) => p.profile_id !== c.profile.id).map((p) => ({ profile_id: p.profile_id, last_read_at: p.last_read_at }));
  return ok({ conversation: conv, members: people.map((p) => p.profile), reads, messages: msgs.map((m) => ({ ...m, attachments: atts.filter((a) => a.message_id === m.id), request: reqs.find((r) => r.message_id === m.id) ?? null, reactions: countReactions(reactions.filter((r) => r.message_id === m.id), c.profile.id) })) });
});

export const POST = route(async (req: NextRequest, { params }: Ctx) => {
  const { id } = await params;
  const c = await requireUser(req);
  await Promise.all([member(id, c.profile.id), rateLimit(`msg:${c.profile.id}`, 40, 60)]);
  const b = await body(req, z.object({ body: z.string().trim().max(4000).default(""), attachmentIds: z.array(z.string().uuid()).max(5).default([]) }));
  if (!b.body && !b.attachmentIds.length) throw bad("Empty message");
  const msg = must(await db().from("messages").insert({ conversation_id: id, sender_id: c.profile.id, body: b.body }).select("id, sender_id, kind, body, created_at").single()) as { id: string };
  if (b.attachmentIds.length) {
    await db().from("attachments").update({ message_id: msg.id }).in("id", b.attachmentIds).eq("conversation_id", id).eq("uploader_id", c.profile.id).is("message_id", null);
  }
  // The message is saved, so the sender is answered now. Telling the other people is finished right after, without making the sender wait for it.
  after(async () => {
    try {
      const others = must(await db().from("conversation_members").select("profile_id").eq("conversation_id", id).neq("profile_id", c.profile.id)) as { profile_id: string }[];
      if (others.length) await db().from("notifications").insert(others.map((o) => ({ profile_id: o.profile_id, type: "message", actor_id: c.profile.id, entity_type: "conversation", entity_id: id, body: "sent you a message" })));
    } catch (e) {
      console.error("[chat] could not notify the other people in the chat:", (e as Error).message);
    }
  });
  return ok(msg);
});
