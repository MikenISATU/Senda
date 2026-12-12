import "server-only";
import { Asset } from "@stellar/stellar-sdk";
import { bad } from "./http";
import { getBalances } from "@/lib/stellar/account";
import { formatAmount, fromStroops, toStroops } from "@/lib/stellar/amount";
import { asset, horizon, type AssetCode } from "@/lib/stellar/network";
import { gapPercent, marketRate, SWAP_WARN_BELOW_MARKET_PERCENT } from "@/lib/prices";
import { getPrices } from "./oracle";

/** If the price moves more than this between the quote and the swap, the swap is cancelled and nothing moves. */
export const SWAP_SLIPPAGE_BPS = 100; // 1%
const MIN_SEND: Record<AssetCode, string> = { XLM: "1", USDC: "0.1" };

export type SwapQuote = {
  from: AssetCode; to: AssetCode;
  send: bigint; receive: bigint; minReceive: bigint;
  /** How many `to` you get for 1 `from`, for display. */
  rate: string;
  path: Asset[];
};

export const other = (c: AssetCode): AssetCode => (c === "XLM" ? "USDC" : "XLM");

/** The amount typed into the swap form, checked. Throws a plain message when it can't be used. */
export function parseSend(from: AssetCode, amount: string): bigint {
  let send: bigint;
  try { send = toStroops(amount); } catch { throw bad("Enter an amount, for example 10."); }
  if (send < toStroops(MIN_SEND[from])) throw bad(`The smallest swap is ${MIN_SEND[from]} ${from}.`);
  return send;
}

/**
 * Best price right now on Stellar's built-in exchange for swapping between
 * XLM and USDC. Throws a plain message when the swap can't be done.
 */
export async function quoteSwap(from: AssetCode, amount: string): Promise<SwapQuote> {
  const send = parseSend(from, amount);
  const to = other(from);
  const page = await horizon().strictSendPaths(asset(from), fromStroops(send), [asset(to)]).call().catch(() => null);
  const best = (page?.records ?? [])
    .map((r) => ({ receive: toStroops(r.destination_amount), path: r.path }))
    .sort((a, b) => (a.receive > b.receive ? -1 : a.receive < b.receive ? 1 : 0))[0];
  if (!best || best.receive <= 0n) throw bad(`Nobody is offering ${to} for ${from} right now. Try a smaller amount, or try again later.`);
  const minReceive = (best.receive * BigInt(10_000 - SWAP_SLIPPAGE_BPS)) / 10_000n;
  const path = best.path.map((p) => (p.asset_type === "native" ? Asset.native() : new Asset(p.asset_code!, p.asset_issuer!)));
  const rate = formatAmount((best.receive * 10_000_000n) / send, 4);
  return { from, to, send, receive: best.receive, minReceive, rate, path };
}

/** Can this wallet make the swap? Throws a plain message if not. */
export async function assertCanSwap(address: string, q: Pick<SwapQuote, "from" | "to" | "send">) {
  const b = await getBalances(address);
  if (!b.exists) throw bad("Your wallet isn't active yet. Add some test money first.");
  if (q.to === "USDC" && b.usdc === null) throw bad("Turn on USDC in your wallet first, then swap.");
  if (q.from === "XLM") {
    // Keep enough XLM for the network fee; the locked reserve is already excluded from "available".
    const spendable = toStroops(b.xlmAvailable) - toStroops("0.01");
    if (q.send > spendable) throw bad(`You can swap up to ${formatAmount(spendable > 0n ? spendable : 0n, 2)} XLM. A little XLM always stays in your wallet.`);
  } else if (q.send > toStroops(b.usdc ?? "0")) {
    throw bad(`You only have ${formatAmount(toStroops(b.usdc ?? "0"), 2)} USDC.`);
  }
}

/**
 * The amounts of a quote as plain numbers ("2390.2871", never "2,390.2871"),
 * for the swap form and for the saved record. The form adds the separators.
 */
export function quoteAmounts(q: { send: bigint; receive: bigint; minReceive: bigint }): { send: string; receive: string; minReceive: string } {
  return { send: fromStroops(q.send), receive: fromStroops(q.receive), minReceive: fromStroops(q.minReceive) };
}

export type MarketCheck = { rate: string; gapPercent: number; warn: boolean; source: string };

/**
 * Compares the exchange's price with the live market price, so a person
 * can see when a swap is a bad deal before approving it. Null when no market
 * price is available; the swap still works, just without the comparison.
 */
export async function marketCheck(q: Pick<SwapQuote, "from" | "to" | "send" | "receive">): Promise<MarketCheck | null> {
  const sheet = await getPrices();
  const market = marketRate(sheet, q.from, q.to);
  if (!sheet || market === null || q.send <= 0n) return null;
  const gap = gapPercent(Number(q.receive) / Number(q.send), market);
  return { rate: market.toFixed(4), gapPercent: Math.round(gap * 10) / 10, warn: gap <= -SWAP_WARN_BELOW_MARKET_PERCENT, source: sheet.source };
}

/** One plain line for the review screen. */
export function marketLine(m: MarketCheck): string {
  if (Math.abs(m.gapPercent) < 0.5) return "Same as the market price";
  return m.gapPercent < 0 ? `${Math.abs(m.gapPercent)}% below the market price` : `${m.gapPercent}% above the market price`;
}
