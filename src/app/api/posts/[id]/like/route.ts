import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { body, notFound, ok, rateLimit, route } from "@/lib/server/http";
import { db } from "@/lib/server/supabase";
import { DEFAULT_REACTION, emojiOf, nextReaction, REACTION_KEYS, type ReactionKey } from "@/lib/reactions";

/**
 * React to a post, or take the reaction back.
 * No reaction in the request means the heart, so the old "like" tap still works.
 * One reaction per person per post: tapping the same one again removes it,
 * tapping another one swaps it.
 */
export const POST = route(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const c = await requireUser(req);
  await rateLimit(`like:${c.profile.id}`, 60, 60);
  const b = await body(req, z.object({ reaction: z.enum(REACTION_KEYS).optional() }));
  const post = await db().from("posts").select("author_id").eq("id", id).eq("status", "active").maybeSingle();
  if (!post.data) throw notFound();

  // Before migration 0010 the likes table has no reaction column: everything is a heart.
  let existing = await db().from("likes").select("post_id, reaction").eq("post_id", id).eq("profile_id", c.profile.id).maybeSingle();
  const hasReactions = !existing.error;
  if (!hasReactions) existing = (await db().from("likes").select("post_id").eq("post_id", id).eq("profile_id", c.profile.id).maybeSingle()) as typeof existing;
  const current: ReactionKey | null = existing.data ? ((existing.data as { reaction?: ReactionKey }).reaction ?? DEFAULT_REACTION) : null;
  const tapped: ReactionKey = hasReactions ? b.reaction ?? current ?? DEFAULT_REACTION : DEFAULT_REACTION;
  const next = nextReaction(current, tapped);

  if (next === null) {
    await db().from("likes").delete().eq("post_id", id).eq("profile_id", c.profile.id);
    return ok({ liked: false, reaction: null });
  }
  if (current) {
    await db().from("likes").update({ reaction: next }).eq("post_id", id).eq("profile_id", c.profile.id);
    return ok({ liked: true, reaction: next });
  }
  await db().from("likes").insert(hasReactions ? { post_id: id, profile_id: c.profile.id, reaction: next } : { post_id: id, profile_id: c.profile.id });
  // A new reaction tells the author. Swapping one reaction for another does not send a second notice.
  if (post.data.author_id !== c.profile.id) {
    await db().from("notifications").insert({ profile_id: post.data.author_id, type: "like", actor_id: c.profile.id, entity_type: "post", entity_id: id, body: next === DEFAULT_REACTION ? "liked your post" : `reacted ${emojiOf(next)} to your post` });
  }
  return ok({ liked: true, reaction: next });
});
