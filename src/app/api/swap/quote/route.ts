import { NextRequest } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { DESK_NAME, deskOffer } from "@/lib/server/desk";
import { bad, ok, rateLimit, route } from "@/lib/server/http";
import { marketCheck, parseSend, quoteSwap, SWAP_SLIPPAGE_BPS } from "@/lib/server/swap";
import { formatAmount } from "@/lib/stellar/amount";

/**
 * Live price for swapping XLM and USDC. Read-only: nothing is prepared or moved.
 *
 * On the test network the swap is done with Senda's test swap pool at the
 * live market price ("pool"). Everywhere else, and whenever the pool can't
 * take the swap, it uses Stellar's built-in exchange ("exchange").
 */
export const GET = route(async (req: NextRequest) => {
  const c = await requireUser(req);
  await rateLimit(`swapq:${c.profile.id}`, 60, 60);
  const from = req.nextUrl.searchParams.get("from");
  if (from !== "XLM" && from !== "USDC") throw bad("Choose XLM or USDC.");
  const amount = req.nextUrl.searchParams.get("amount") ?? "";
  const offer = await deskOffer(c.profile.id, from, parseSend(from, amount));
  if (offer.ok) {
    const d = offer.quote;
    return ok({
      mode: "pool" as const,
      from: d.from, to: d.to,
      send: formatAmount(d.send, 7), receive: formatAmount(d.receive, 7), minReceive: formatAmount(d.receive, 7),
      rate: d.rate, slippagePercent: 0,
      market: { rate: d.rate, gapPercent: 0, warn: false, source: d.source },
      pool: { name: DESK_NAME, dailyLimitUsd: d.userDailyUsd, leftUsd: Math.floor(d.leftUsd * 100) / 100 },
    });
  }
  const q = await quoteSwap(from, amount);
  return ok({
    mode: "exchange" as const,
    from: q.from, to: q.to,
    send: formatAmount(q.send, 7), receive: formatAmount(q.receive, 7), minReceive: formatAmount(q.minReceive, 7),
    rate: q.rate, slippagePercent: SWAP_SLIPPAGE_BPS / 100,
    // Live market price for the same pair, to show how good this price is.
    market: await marketCheck(q),
    // Why the market-price pool isn't doing this swap, when there is one.
    poolNote: offer.reason,
  });
});
