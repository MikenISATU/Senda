import { NextRequest } from "next/server";
import { optionalUser } from "@/lib/server/auth";
import { env } from "@/lib/server/env";
import { notFound, ok, route } from "@/lib/server/http";
import { db, must, PUBLIC_PROFILE_FIELDS } from "@/lib/server/supabase";

const MIGRATION = "supabase/migrations/20261229000014_profile_banner.sql";

/**
 * One person's profile.
 *
 * The banner comes from migration 0014 and is asked for by itself, so that a database without it still
 * answers with the profile, as it always did. `banner` is then left out altogether, which the page reads
 * as "banners are not switched on" and shows the profile without one. With the migration run, `banner`
 * is the picture's address, or null when the person has none.
 */
export const GET = route(async (req: NextRequest, { params }: { params: Promise<{ username: string }> }) => {
  const { username } = await params;
  const viewer = await optionalUser(req);
  const p = must(await db().from("profiles").select(PUBLIC_PROFILE_FIELDS).eq("username", username.toLowerCase()).eq("is_banned", false).maybeSingle()) as { id: string } | null;
  if (!p) throw notFound("User not found");
  // These lookups do not depend on each other, so they go out together.
  const [wallet, banner, follow] = await Promise.all([
    db().from("linked_wallets").select("address").eq("profile_id", p.id).eq("network", env().STELLAR_NETWORK).eq("is_primary", true).maybeSingle(),
    db().from("profiles").select("banner_url").eq("id", p.id).maybeSingle(),
    viewer ? db().from("follows").select("follower_id").eq("follower_id", viewer.profile.id).eq("followee_id", p.id).maybeSingle() : null,
  ]);
  const w = must(wallet) as { address: string } | null;
  if (banner.error) console.warn(`[profile] banners unavailable (run ${MIGRATION}): ${banner.error.message}`);
  const b = banner.error ? {} : { banner: (banner.data as { banner_url: string | null } | null)?.banner_url ?? null };
  return ok({ profile: p, ...b, wallet: w?.address ?? null, following: !!follow?.data, isSelf: viewer?.profile.id === p.id });
});
