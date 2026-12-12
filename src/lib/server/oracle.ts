import "server-only";
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { priceToDecimal, type PricedAsset, type PriceSheet } from "@/lib/prices";
import { network } from "@/lib/stellar/network";
import { simulateRead } from "@/lib/stellar/tx";
import { env } from "./env";
import { marketPrices } from "./market";

/**
 * Where Senda's prices come from. Reflector is asked first; when it has no
 * fresh price, GeckoTerminal and then CoinGecko are asked (lib/server/market.ts).
 *
 * Reflector is the price oracle on Stellar (reflector.network). Senda reads
 * two of its public feeds, both priced in US dollars:
 *   - the crypto feed, for XLM and USDC
 *   - the foreign exchange feed, for other currencies
 * Reads are free contract simulations: nothing is signed or submitted.
 *
 * Testnet ids are the ones published on developers.stellar.org. On mainnet
 * nothing is assumed: set both ids, or prices stay off.
 */
const TESTNET_FEEDS = {
  crypto: "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
  fx: "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W",
};

/** Reflector publishes every 5 minutes. A price older than this is not "live": a back-up source is asked instead. */
const REFLECTOR_FRESH_SECONDS = 15 * 60;
/** With no source answering, the last good prices are shown for this long, then values are hidden. */
const STALE_AFTER_SECONDS = 30 * 60;
const CACHE_MS = 30_000;
/** Listed on the exchange feed but not a currency people spend (gold, silver). */
const NOT_MONEY = new Set(["XAU", "XAG", "XPT", "XPD"]);

export function oracleConfig(): { crypto: string; fx: string | null } | null {
  const e = env();
  const testnet = network().isTestnet;
  const crypto = e.REFLECTOR_CRYPTO_ORACLE_CONTRACT_ID || (testnet ? TESTNET_FEEDS.crypto : undefined);
  if (!crypto) return null;
  return { crypto, fx: e.REFLECTOR_FX_ORACLE_CONTRACT_ID || (testnet ? TESTNET_FEEDS.fx : null) };
}

/** Reflector's `Asset::Other(Symbol)`, used for tickers like XLM or EUR. */
const ticker = (code: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol(code)]);

type Reading = { price: bigint; timestamp: number };

async function lastPrice(feed: string, code: string): Promise<Reading | null> {
  const v = await simulateRead(feed, "lastprice", [ticker(code)]);
  const d = v ? (scValToNative(v) as { price?: bigint; timestamp?: bigint } | null) : null;
  if (!d || d.price === undefined || d.price <= 0n) return null;
  return { price: BigInt(d.price), timestamp: Number(d.timestamp ?? 0) };
}

const decimalsOf = new Map<string, number>();
async function decimals(feed: string): Promise<number> {
  const hit = decimalsOf.get(feed);
  if (hit !== undefined) return hit;
  const v = await simulateRead(feed, "decimals", []);
  const n = Number(v ? scValToNative(v) : NaN);
  if (!Number.isInteger(n) || n < 0 || n > 30) throw new Error("Oracle returned an unexpected number of decimals.");
  decimalsOf.set(feed, n);
  return n;
}

async function fxCodes(feed: string): Promise<string[]> {
  const v = await simulateRead(feed, "assets", []);
  const list = (v ? scValToNative(v) : []) as unknown[];
  return list
    .map((a) => (Array.isArray(a) && a[0] === "Other" ? String(a[1]) : ""))
    .filter((c) => /^[A-Z]{3}$/.test(c) && !NOT_MONEY.has(c) && c !== "USD")
    .slice(0, 30);
}

async function readSheet(cfg: { crypto: string; fx: string | null }): Promise<PriceSheet> {
  const cd = await decimals(cfg.crypto);
  const assets: PricedAsset[] = ["XLM", "USDC"];
  const crypto = await Promise.all(assets.map((a) => lastPrice(cfg.crypto, a).catch(() => null)));
  const usd: PriceSheet["usd"] = {};
  let newest = 0;
  assets.forEach((a, i) => {
    const r = crypto[i];
    if (!r) return;
    usd[a] = priceToDecimal(r.price, cd);
    newest = Math.max(newest, r.timestamp);
  });

  const fiat: Record<string, string> = {};
  if (cfg.fx) {
    try {
      const fd = await decimals(cfg.fx);
      const codes = await fxCodes(cfg.fx);
      const rows = await Promise.all(codes.map((c) => lastPrice(cfg.fx!, c).catch(() => null)));
      codes.forEach((c, i) => { if (rows[i]) fiat[c] = priceToDecimal(rows[i]!.price, fd); });
    } catch (e) {
      // Other currencies are a nicety. Dollar values still work without them.
      console.error("[oracle] fx feed", (e as Error).message);
    }
  }
  const age = newest ? Date.now() / 1000 - newest : Infinity;
  return { source: "Reflector", updatedAt: newest ? new Date(newest * 1000).toISOString() : null, stale: !usd.XLM || age > REFLECTOR_FRESH_SECONDS, usd, fiat };
}

type Readers = { reflector: () => Promise<PriceSheet>; market: typeof marketPrices };

/**
 * One fresh price sheet, in this order:
 *   1. Reflector, when its newest price is recent
 *   2. GeckoTerminal, then CoinGecko (real market prices, no key needed)
 * Other currencies (EUR and so on) always come from Reflector's exchange-rate feed.
 * Returns a stale sheet when nothing answers, so the caller can fall back to the last good one.
 */
export async function buildSheet(r: Readers): Promise<PriceSheet> {
  const oracle = await r.reflector().catch((e) => {
    console.error("[oracle]", (e as Error).message);
    return null;
  });
  if (oracle && !oracle.stale && oracle.usd.XLM && oracle.usd.USDC) return oracle;
  const backup = await r.market();
  if (backup) return { source: backup.source, updatedAt: new Date().toISOString(), stale: false, usd: backup.usd, fiat: oracle?.fiat ?? {} };
  return oracle ?? { source: "Reflector", updatedAt: null, stale: true, usd: {}, fiat: {} };
}

let cache: { at: number; sheet: PriceSheet } | null = null;

/** The last sheet that had a live price, kept as the final fallback. */
let lastGood: PriceSheet | null = null;

/**
 * Current prices, or null when prices are not set up. Never throws: a price
 * outage must not stop anyone from sending money, it only hides the estimates.
 */
export async function getPrices(force = false): Promise<PriceSheet | null> {
  const cfg = oracleConfig();
  if (!cfg) return null;
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache.sheet;
  let sheet = await buildSheet({ reflector: () => readSheet(cfg), market: marketPrices });
  if (!sheet.stale) lastGood = sheet;
  else if (lastGood) {
    // Every source failed just now: keep showing the last good prices for a while.
    const age = lastGood.updatedAt ? (Date.now() - Date.parse(lastGood.updatedAt)) / 1000 : Infinity;
    sheet = { ...lastGood, stale: age > STALE_AFTER_SECONDS };
  }
  cache = { at: Date.now(), sheet };
  return sheet;
}
