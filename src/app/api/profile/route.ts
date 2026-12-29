import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { body, HttpError, ok, route } from "@/lib/server/http";
import { db, must } from "@/lib/server/supabase";

const MIGRATION = "supabase/migrations/20261229000014_profile_banner.sql";
const OWN_PICTURE = /^avatars\/[0-9a-f-]{36}\/[\w.-]+$/;

const Body = z.object({
  displayName: z.string().trim().min(1).max(50).optional(),
  bio: z.string().trim().max(280).optional(),
  avatarPath: z.string().regex(OWN_PICTURE).optional(),
  // A path sets the banner, null takes it off, leaving it out keeps it as it is.
  bannerPath: z.string().regex(OWN_PICTURE).nullable().optional(),
});

/** The public address of a picture the caller uploaded. A path under anyone else's folder is refused. */
function ownPicture(path: string, profileId: string): string {
  if (!path.startsWith(`avatars/${profileId}/`)) throw new Error("bad path");
  return db().storage.from("avatars").getPublicUrl(path.replace(/^avatars\//, "")).data.publicUrl;
}

export const PATCH = route(async (req: NextRequest) => {
  const c = await requireUser(req);
  const b = await body(req, Body);
  const patch: Record<string, string | null> = {};
  if (b.displayName !== undefined) patch.display_name = b.displayName;
  if (b.bio !== undefined) patch.bio = b.bio;
  if (b.avatarPath) patch.avatar_url = ownPicture(b.avatarPath, c.profile.id);
  if (b.bannerPath !== undefined) patch.banner_url = b.bannerPath === null ? null : ownPicture(b.bannerPath, c.profile.id);
  const r = await db().from("profiles").update(patch).eq("id", c.profile.id).select("*").single();
  // Banners come from migration 0014. Until it has been run, a save that touches the banner says so plainly
  // and changes nothing; a save without a banner works exactly as before.
  if (r.error && "banner_url" in patch && /banner_url/.test(r.error.message)) {
    console.warn(`[profile] banners unavailable (run ${MIGRATION}): ${r.error.message}`);
    throw new HttpError(503, "Banners are not switched on yet. Please try again later.", "NOT_CONFIGURED");
  }
  return ok(must(r));
});
