import "server-only";
import { Asset, Networks } from "@stellar/stellar-sdk";
import type { PricedAsset, PriceSource } from "@/lib/prices";

/**
 * Back-up price sources, used only when the Reflector oracle cannot give a
 * fresh price. Both are free public market-data services that need no key:
 *   - GeckoTerminal: prices of the real XLM and USDC tokens on Stellar's exchanges
 *   - CoinGecko: the general market price of XLM and USDC
 * They are read-only GET requests. Nothing about a user is ever sent.
 */

export type MarketPrices = Record<PricedAsset, string>;

/** USDC on Stellar's public network, issued by Circle. Used only to look prices up. */
const MAINNET_USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
/** The real tokens' addresses on Stellar's public network, which is what market sites list. */
export const marketTokens = () => ({
  XLM: Asset.native().contractId(Networks.PUBLIC),
  USDC: new Asset("USDC", MAINNET_USDC_ISSUER).contractId(Networks.PUBLIC),
});

/** A price far outside these ranges is a broken answer, not a market move. */
const RANGE: Record<PricedAsset, [number, number]> = { XLM: [0.001, 100], USDC: [0.9, 1.1] };
export function plausible(asset: PricedAsset, price: unknown): price is string | number {
  const n = typeof price === "string" || typeof price === "number" ? Number(price) : NaN;
  return Number.isFinite(n) && n >= RANGE[asset][0] && n <= RANGE[asset][1];
}

const tidy = (price: string | number) => Number(price).toFixed(7);

/** GeckoTerminal answers { data: { attributes: { token_prices: { "<token address>": "0.1243" } } } }. */
export function parseGeckoTerminal(json: unknown, tokens = marketTokens()): MarketPrices | null {
  const map = (json as { data?: { attributes?: { token_prices?: Record<string, unknown> } } } | null)?.data?.attributes?.token_prices;
  if (!map || typeof map !== "object") return null;
  const find = (address: string) => Object.entries(map).find(([k]) => k.toLowerCase() === address.toLowerCase())?.[1];
  const xlm = find(tokens.XLM);
  const usdc = find(tokens.USDC);
  if (!plausible("XLM", xlm) || !plausible("USDC", usdc)) return null;
  return { XLM: tidy(xlm), USDC: tidy(usdc) };
}

/** CoinGecko answers { stellar: { usd: 0.1243 }, "usd-coin": { usd: 0.9998 } }. */
export function parseCoinGecko(json: unknown): MarketPrices | null {
  const j = json as { stellar?: { usd?: unknown }; "usd-coin"?: { usd?: unknown } } | null;
  const xlm = j?.stellar?.usd;
  const usdc = j?.["usd-coin"]?.usd;
  if (!plausible("XLM", xlm) || !plausible("USDC", usdc)) return null;
  return { XLM: tidy(xlm), USDC: tidy(usdc) };
}

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(4_000), cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

type Source = { name: Exclude<PriceSource, "Reflector">; read: () => Promise<MarketPrices | null> };

export const MARKET_SOURCES: Source[] = [
  {
    name: "GeckoTerminal",
    read: async () => {
      const t = marketTokens();
      return parseGeckoTerminal(await getJson(`https://api.geckoterminal.com/api/v2/simple/networks/stellar/token_price/${t.XLM},${t.USDC}`), t);
    },
  },
  {
    name: "CoinGecko",
    read: async () => parseCoinGecko(await getJson("https://api.coingecko.com/api/v3/simple/price?ids=stellar,usd-coin&vs_currencies=usd")),
  },
];

/** Tries each back-up source in order and returns the first good answer. Never throws. */
export async function marketPrices(sources: Source[] = MARKET_SOURCES): Promise<{ source: Source["name"]; usd: MarketPrices } | null> {
  for (const s of sources) {
    try {
      const usd = await s.read();
      if (usd) return { source: s.name, usd };
      console.error(`[prices] ${s.name}: no usable price in the answer`);
    } catch (e) {
      console.error(`[prices] ${s.name}:`, (e as Error).message);
    }
  }
  return null;
}
