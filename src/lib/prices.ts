/**
 * Price maths shared by the server and the browser. No network calls here.
 * Prices come from the Reflector oracle on Stellar, with GeckoTerminal and
 * CoinGecko as back-ups when Reflector has no fresh price (see lib/server/oracle.ts).
 */

export type PricedAsset = "XLM" | "USDC";
export type PriceSource = "Reflector" | "GeckoTerminal" | "CoinGecko";

export const PRICE_SOURCE_URL: Record<PriceSource, string> = {
  Reflector: "https://reflector.network",
  GeckoTerminal: "https://www.geckoterminal.com/stellar/pools",
  CoinGecko: "https://www.coingecko.com/en/coins/stellar",
};

export type PriceSheet = {
  /** Where the XLM and USDC prices came from this time. */
  source: PriceSource;
  /** When that source last published, ISO time. Null when nothing could be read. */
  updatedAt: string | null;
  /** True when the newest price is too old to show next to money. */
  stale: boolean;
  /** US dollars for one unit of the asset. */
  usd: Partial<Record<PricedAsset, string>>;
  /** US dollars for one unit of each other currency, for example EUR: "1.0805". */
  fiat: Record<string, string>;
};

/** Oracle prices are whole numbers with a fixed number of decimals (14 on Reflector). */
export function priceToDecimal(price: bigint, decimals: number, places = 7): string {
  if (price < 0n) throw new Error("Negative price");
  const scale = 10n ** BigInt(decimals);
  const whole = price / scale;
  const frac = (price % scale).toString().padStart(decimals, "0").slice(0, places).padEnd(places, "0");
  return places > 0 ? `${whole}.${frac}` : `${whole}`;
}

/** Currencies the sheet can show: US dollars first, then whatever the oracle lists. */
export function currencies(sheet: PriceSheet | null | undefined): string[] {
  return ["USD", ...Object.keys(sheet?.fiat ?? {}).sort()];
}

/** What `amount` of an asset is worth in `currency`. Null when it can't be worked out. */
export function valueIn(sheet: PriceSheet | null | undefined, asset: PricedAsset, amount: string | number, currency = "USD"): number | null {
  if (!sheet || sheet.stale) return null;
  const usd = Number(sheet.usd[asset]);
  const n = Number(amount);
  if (!Number.isFinite(usd) || usd <= 0 || !Number.isFinite(n)) return null;
  if (currency === "USD") return n * usd;
  const per = Number(sheet.fiat[currency]);
  if (!Number.isFinite(per) || per <= 0) return null;
  return (n * usd) / per;
}

/** How many `to` one `from` is worth at the oracle price. */
export function marketRate(sheet: PriceSheet | null | undefined, from: PricedAsset, to: PricedAsset): number | null {
  const a = valueIn(sheet, from, 1);
  const b = valueIn(sheet, to, 1);
  return a === null || b === null ? null : a / b;
}

/**
 * How far an exchange price is from the oracle price, in percent.
 * Negative means the person gets less than the market price.
 */
export function gapPercent(offeredRate: number, market: number): number {
  return ((offeredRate - market) / market) * 100;
}

/** A swap this much worse than the market price gets a clear warning. */
export const SWAP_WARN_BELOW_MARKET_PERCENT = 3;

/**
 * Everything in a wallet as one amount: dollars (USDC) and XLM together at the market price.
 * Null while the balances or the price are not known, so a partial total is never shown.
 */
export function walletTotal(sheet: PriceSheet | null | undefined, balances: { xlm: string; usdc: string | null } | null | undefined, currency = "USD"): number | null {
  if (!balances) return null;
  const usdc = valueIn(sheet, "USDC", balances.usdc ?? "0", currency);
  const xlm = valueIn(sheet, "XLM", balances.xlm, currency);
  return usdc !== null && xlm !== null ? usdc + xlm : null;
}

export function formatFiat(value: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: value !== 0 && Math.abs(value) < 1 ? 4 : 2 }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}
