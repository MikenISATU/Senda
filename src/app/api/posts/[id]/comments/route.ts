import { after, NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { body, notFound, ok, rateLimit, route } from "@/lib/server/http";
import { db, must, PUBLIC_PROFILE_FIELDS } from "@/lib/server/supabase";

type Ctx = { params: Promise<{ id: string }> };

/** How long the same comment from the same person counts as a repeat instead of a new comment. */
const REPEAT_WINDOW_MS = 10_000;

export const GET = route(async (_req: NextRequest, { params }: Ctx) => {
  const { id } = await params;
  const rows = must(await db().from("comments").select(`id, body, created_at, author:profiles!comments_author_id_fkey(${PUBLIC_PROFILE_FIELDS})`).eq("post_id", id).eq("status", "active").order("created_at", { ascending: true }).limit(200));
  return ok(rows);
});

export const POST = route(async (req: NextRequest, { params }: Ctx) => {
  const { id } = await params;
  const c = await requireUser(req);
  const b = await body(req, z.object({ body: z.string().trim().min(1).max(1000) }));
  // The same words from the same person on the same post within a few seconds is a repeat of one comment
  // (a second tap, or the browser sending again on a slow connection), so the first one is returned and nothing is added.
  const since = new Date(Date.now() - REPEAT_WINDOW_MS).toISOString();
  // These three checks do not depend on each other, so they go to the database together. Too many comments still stops here first.
  const [, post, repeat] = await Promise.all([
    rateLimit(`comment:${c.profile.id}`, 20, 60),
    db().from("posts").select("author_id").eq("id", id).eq("status", "active").maybeSingle(),
    db().from("comments").select("id, body, created_at").eq("post_id", id).eq("author_id", c.profile.id).eq("body", b.body).eq("status", "active").gte("created_at", since).order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (!post.data) throw notFound();
  if (repeat.data) return ok(repeat.data);
  const row = must(await db().from("comments").insert({ post_id: id, author_id: c.profile.id, body: b.body }).select("id, body, created_at").single());
  const author = post.data.author_id as string;
  if (author !== c.profile.id) {
    // The comment is saved, so the writer is answered now. The post's author is told right after.
    after(async () => {
      const { error } = await db().from("notifications").insert({ profile_id: author, type: "comment", actor_id: c.profile.id, entity_type: "post", entity_id: id, body: "commented on your post" });
      if (error) console.error("[comments] could not notify the post's author:", error.message);
    });
  }
  return ok(row);
});
