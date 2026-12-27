import { NextRequest } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { bad, notFound, ok, rateLimit, route } from "@/lib/server/http";
import { db, must } from "@/lib/server/supabase";

type Ctx = { params: Promise<{ id: string }> };

/** The post that is really being shared: sharing someone's share shares the first post. */
async function targetOf(id: string) {
  const orig = await db().from("posts").select("id, author_id, repost_of").eq("id", id).eq("status", "active").maybeSingle();
  if (!orig.data) throw notFound();
  return { target: (orig.data.repost_of ?? orig.data.id) as string, author: orig.data.author_id as string };
}

/** Share a post to your followers. One share per person per post. Your own post can be shared too. */
export const POST = route(async (req: NextRequest, { params }: Ctx) => {
  const { id } = await params;
  const c = await requireUser(req);
  await rateLimit(`repost:${c.profile.id}`, 20, 60);
  const { target, author } = await targetOf(id);
  const dup = await db().from("posts").select("id").eq("author_id", c.profile.id).eq("repost_of", target).eq("status", "active").limit(1).maybeSingle();
  if (dup.data) throw bad("You already reposted this.", "ALREADY_SHARED");
  const row = must(await db().from("posts").insert({ author_id: c.profile.id, body: "", repost_of: target }).select("id").single());
  if (author !== c.profile.id) {
    await db().from("notifications").insert({ profile_id: author, type: "repost", actor_id: c.profile.id, entity_type: "post", entity_id: target, body: "reposted your post" });
  }
  return ok(row);
});

/**
 * Take your share back. Only the caller's own share of that post is removed: the post itself, and
 * anyone else's share of it, are never touched. Doing it twice is harmless.
 */
export const DELETE = route(async (req: NextRequest, { params }: Ctx) => {
  const { id } = await params;
  const c = await requireUser(req);
  await rateLimit(`repost:${c.profile.id}`, 20, 60);
  const { target } = await targetOf(id);
  const gone = must(await db().from("posts").delete().eq("author_id", c.profile.id).eq("repost_of", target).select("id")) as { id: string }[];
  return ok({ removed: gone.length });
});
