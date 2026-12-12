import { NextRequest } from "next/server";
import { HttpError, ipHash, ok, rateLimit, route } from "@/lib/server/http";
import { getPrices } from "@/lib/server/oracle";

/**
 * Live market prices, used to show what a balance or an amount is worth.
 * Reflector (the oracle on Stellar) first, then GeckoTerminal and CoinGecko as
 * back-ups. Read-only and public: it holds no user data.
 */
export const GET = route(async (req: NextRequest) => {
  // Prices never touch user data, so a database problem must not hide them: only a real "too many requests" stops here.
  await rateLimit(`prices:${ipHash(req)}`, 120, 60).catch((e) => { if (e instanceof HttpError && e.status === 429) throw e; });
  const sheet = await getPrices();
  if (!sheet) throw new HttpError(503, "Prices are not switched on.", "NOT_CONFIGURED");
  return ok(sheet);
});
