import { after, NextRequest } from "next/server";
import { z } from "zod";
import { optionalUser, requireUser } from "@/lib/server/auth";
import { body, HttpError, notFound, ok, rateLimit, route } from "@/lib/server/http";
import { db, must, PUBLIC_PROFILE_FIELDS } from "@/lib/server/supabase";
import { commentNotices, mentionsIn } from "@/lib/comments";
import { countReactions } from "@/lib/reactions";

type Ctx = { params: Promise<{ id: string }> };

/** How long the same comment from the same person counts as a repeat instead of a new comment. */
const REPEAT_WINDOW_MS = 10_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIGRATION = "supabase/migrations/20261227000013_comment_replies_reactions.sql";
const AUTHOR = `author:profiles!comments_author_id_fkey(${PUBLIC_PROFILE_FIELDS})`;

/**
 * The comments on a post, oldest first. A reply carries the id of the comment it answers in parent_id.
 *
 * Replies and comment reactions come from migration 0013. Until it has been run the comments still load,
 * as they always did: without parent_id and without reactions. The page reads a missing parent_id as
 * "replies and reactions are not switched on" and leaves those controls out.
 */
export const GET = route(async (req: NextRequest, { params }: Ctx) => {
  const { id } = await params;
  const list = (fields: string) => db().from("comments").select(fields).eq("post_id", id).eq("status", "active").order("created_at", { ascending: true }).limit(200);
  // Who is looking only decides which reactions are marked as theirs. The lookups go out together.
  const [viewer, full, reacted] = await Promise.all([
    optionalUser(req),
    list(`id, body, created_at, parent_id, ${AUTHOR}`),
    db().from("comment_reactions").select("comment_id, profile_id, reaction").eq("post_id", id).not("reaction", "is", null),
  ]);
  if (full.error) {
    console.warn(`[comments] replies unavailable (run ${MIGRATION}): ${full.error.message}`);
    return ok(must(await list(`id, body, created_at, ${AUTHOR}`)));
  }
  if (reacted.error) console.warn(`[comments] comment_reactions unavailable (run ${MIGRATION}): ${reacted.error.message}`);
  const reactions = (reacted.data ?? []) as { comment_id: string; profile_id: string; reaction: string | null }[];
  const rows = full.data as unknown as { id: string }[];
  return ok(rows.map((c) => ({ ...c, reactions: countReactions(reactions.filter((r) => r.comment_id === c.id), viewer?.profile.id ?? null) })));
});

/**
 * Adds a comment, or a reply when parentId names a comment on the same post.
 * A reply to a reply is kept under the same first comment, so threads stay one level deep.
 */
export const POST = route(async (req: NextRequest, { params }: Ctx) => {
  const { id } = await params;
  const c = await requireUser(req);
  const b = await body(req, z.object({ body: z.string().trim().min(1).max(1000), parentId: z.string().regex(UUID).optional() }));
  // The same words from the same person on the same post within a few seconds is a repeat of one comment
  // (a second tap, or the browser sending again on a slow connection), so the first one is returned and nothing is added.
  const since = new Date(Date.now() - REPEAT_WINDOW_MS).toISOString();
  // These checks do not depend on each other, so they go to the database together. Too many comments still stops here first.
  const [, post, repeat, parent] = await Promise.all([
    rateLimit(`comment:${c.profile.id}`, 20, 60),
    db().from("posts").select("author_id").eq("id", id).eq("status", "active").maybeSingle(),
    db().from("comments").select("id, body, created_at").eq("post_id", id).eq("author_id", c.profile.id).eq("body", b.body).eq("status", "active").gte("created_at", since).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    b.parentId ? db().from("comments").select("id, post_id, author_id, parent_id, status").eq("id", b.parentId).maybeSingle() : null,
  ]);
  if (!post.data) throw notFound();
  if (repeat.data) return ok(repeat.data);

  let under: { root: string; author: string } | null = null;
  if (b.parentId) {
    if (parent?.error) {
      console.warn(`[comments] replies unavailable (run ${MIGRATION}): ${parent.error.message}`);
      throw new HttpError(503, "Replies are not switched on yet. Please try again later.", "NOT_CONFIGURED");
    }
    const p = parent?.data as { id: string; post_id: string; author_id: string; parent_id: string | null; status: string } | null | undefined;
    // The comment being answered has to be on this post and still there.
    if (!p || p.post_id !== id || p.status !== "active") throw new HttpError(404, "That comment is no longer there.", "NOT_FOUND");
    under = { root: p.parent_id ?? p.id, author: p.author_id };
  }

  // A plain comment is saved exactly as before, so commenting works whether or not migration 0013 has been run.
  const row = must(under
    ? await db().from("comments").insert({ post_id: id, author_id: c.profile.id, body: b.body, parent_id: under.root }).select("id, body, created_at, parent_id").single()
    : await db().from("comments").insert({ post_id: id, author_id: c.profile.id, body: b.body }).select("id, body, created_at").single());

  // The comment is saved, so the writer is answered now. The people it concerns are told right after:
  // the person answered, anyone tagged with @username, the others in the same thread, and the post's author.
  const me = c.profile.id;
  const postAuthor = post.data.author_id as string;
  const names = mentionsIn(b.body);
  after(async () => {
    try {
      const [tagged, thread] = await Promise.all([
        names.length ? db().from("profiles").select("id").in("username", names).eq("is_banned", false) : null,
        under ? db().from("comments").select("author_id").eq("post_id", id).eq("status", "active").or(`id.eq.${under.root},parent_id.eq.${under.root}`).order("created_at", { ascending: true }).limit(200) : null,
      ]);
      const tell = commentNotices({
        writer: me, postAuthor, answered: under?.author,
        tagged: ((tagged?.data ?? []) as { id: string }[]).map((p) => p.id),
        thread: ((thread?.data ?? []) as { author_id: string }[]).map((r) => r.author_id),
      });
      if (!tell.length) return;
      const { error } = await db().from("notifications").insert(tell.map((t) => ({ ...t, actor_id: me, entity_type: "post", entity_id: id })));
      if (error) console.error("[comments] could not send the notifications:", error.message);
    } catch (e) {
      console.error("[comments] could not work out who to tell:", (e as Error).message);
    }
  });
  return ok(row);
});
