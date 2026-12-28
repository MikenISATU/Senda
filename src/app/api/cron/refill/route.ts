import { timingSafeEqual } from "node:crypto";
import { NextRequest } from "next/server";
import { env } from "@/lib/server/env";
import { HttpError, ok, route } from "@/lib/server/http";
import { refillTreasury } from "@/lib/server/refill";

export const maxDuration = 60;

function authorized(req: NextRequest) {
  const secret = env().CRON_SECRET;
  const got = req.headers.get("authorization")?.replace("Bearer ", "") ?? "";
  if (!secret || got.length !== secret.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(secret));
}

/**
 * Once a day: tops up the test faucet wallet when it is running low (see lib/server/refill.ts).
 * Only the scheduler can call it. Safe to call again: a wallet that has enough, or a day whose
 * limit is used, changes nothing.
 */
export const GET = route(async (req: NextRequest) => {
  if (!authorized(req)) throw new HttpError(401, "Unauthorized", "UNAUTHENTICATED");
  try {
    const report = await refillTreasury();
    console.log("[refill]", JSON.stringify(report));
    return ok(report);
  } catch (e) {
    // Nothing here may take the site down or leak detail: say it failed, keep the reason in the server log.
    console.error("[refill]", (e as Error).message);
    return ok({ ran: false, why: "The refill could not run. See the server log." });
  }
});
