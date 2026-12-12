import { NextRequest } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { ok, route } from "@/lib/server/http";
import { db } from "@/lib/server/supabase";

/** How many notifications this person has not opened yet. Drives the number on the bell. */
export const GET = route(async (req: NextRequest) => {
  const c = await requireUser(req);
  const r = await db().from("notifications").select("id", { count: "exact", head: true }).eq("profile_id", c.profile.id).is("read_at", null);
  return ok({ unread: r.error ? 0 : r.count ?? 0 });
});
