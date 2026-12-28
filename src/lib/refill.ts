/**
 * Rules for the daily refill of the test faucet wallet. Plain functions, no network.
 * Amounts are whole numbers in the smallest unit (1 XLM or 1 USDC = 10,000,000).
 */

/** Written on every refill transaction, so the day's refills can be found again on the network itself. */
export const REFILL_MEMO = "senda refill";
/** A refill swap is cancelled if the price moves more than this between the quote and the swap. */
export const REFILL_SLIPPAGE_BPS = 200n;
const DAY_MS = 86_400_000;

export type RefillSettings = {
  /** Buy USDC only when the wallet holds less than this. */
  belowUsdc: bigint;
  /** The most USDC bought in any 24 hours. */
  dailyUsdc: bigint;
  /** Also bring in fresh XLM when the wallet's spendable XLM is under this. */
  belowXlm: bigint;
};
export type RefillPlan = { buyUsdc: bigint; topUpXlm: boolean; why: string };

/** What today's run should do, from what the wallet holds and what was already bought in the last 24 hours. */
export function planRefill(now: { usdc: bigint; xlm: bigint; boughtToday: bigint }, s: RefillSettings): RefillPlan {
  const left = s.dailyUsdc > now.boughtToday ? s.dailyUsdc - now.boughtToday : 0n;
  const usdcLow = now.usdc < s.belowUsdc;
  const buyUsdc = usdcLow ? left : 0n;
  const topUpXlm = now.xlm < s.belowXlm;
  const why = buyUsdc > 0n
    ? "USDC is under the set amount."
    : usdcLow
      ? "USDC is low, but today's refill limit is already used."
      : topUpXlm ? "XLM is under the set amount." : "The wallet has enough of both.";
  return { buyUsdc, topUpXlm, why };
}

export type RefillSwap =
  /** Receive exactly `usdc`, paying at most `maxXlm`. */
  | { kind: "receive"; usdc: bigint; maxXlm: bigint }
  /** Send exactly `xlm`, receiving at least `minUsdc`. Used when the budget cannot cover the whole amount. */
  | { kind: "send"; xlm: bigint; minUsdc: bigint };

const withSlip = (v: bigint) => v + (v * REFILL_SLIPPAGE_BPS) / 10_000n;
const lessSlip = (v: bigint) => v - (v * REFILL_SLIPPAGE_BPS) / 10_000n;

/**
 * How to buy `want` USDC with at most `budgetXlm`.
 * `costXlm`: what the exchange asks for exactly `want` (null when it has no offer).
 * `forBudgetUsdc`: what the exchange pays for the whole budget (null when it has no offer).
 * Never plans to receive more than `want`: the daily limit is a hard one.
 */
export function chooseSwap(want: bigint, budgetXlm: bigint, q: { costXlm: bigint | null; forBudgetUsdc: bigint | null }): RefillSwap | null {
  if (want <= 0n || budgetXlm <= 0n) return null;
  if (q.costXlm !== null && q.costXlm > 0n && withSlip(q.costXlm) <= budgetXlm) return { kind: "receive", usdc: want, maxXlm: withSlip(q.costXlm) };
  if (q.forBudgetUsdc !== null && q.forBudgetUsdc > 0n && q.forBudgetUsdc <= want) return { kind: "send", xlm: budgetXlm, minUsdc: lessSlip(q.forBudgetUsdc) };
  return null;
}

/** "12.5" -> 125000000n. Horizon always answers with plain decimals of at most 7 places. */
function units(v: unknown): bigint {
  if (typeof v !== "string" || !/^\d+(\.\d{1,7})?$/.test(v)) return 0n;
  const [w, f = ""] = v.split(".");
  return BigInt(w) * 10_000_000n + BigInt(f.padEnd(7, "0"));
}

type PaymentRecord = Record<string, unknown>;
/**
 * USDC that refills delivered to `wallet` in the 24 hours before `nowMs`, read from the wallet's own
 * payment records (asked for together with their transactions). Only successful swaps that carry the
 * refill memo count, so an ordinary payment or a person's swap is never mistaken for a refill.
 */
export function boughtSince(records: PaymentRecord[], wallet: string, usdcIssuer: string, nowMs: number): bigint {
  let sum = 0n;
  for (const r of records) {
    if (r.type !== "path_payment_strict_receive" && r.type !== "path_payment_strict_send") continue;
    if (r.transaction_successful === false || r.to !== wallet) continue;
    if (r.asset_code !== "USDC" || r.asset_issuer !== usdcIssuer) continue;
    const at = Date.parse(String(r.created_at ?? ""));
    if (!Number.isFinite(at) || at <= nowMs - DAY_MS || at > nowMs + 60_000) continue;
    const tx = (typeof r.transaction_attr === "object" && r.transaction_attr ? r.transaction_attr : typeof r.transaction === "object" && r.transaction ? r.transaction : null) as { memo?: unknown; memo_type?: unknown } | null;
    if (!tx || tx.memo_type !== "text" || tx.memo !== REFILL_MEMO) continue;
    sum += units(r.amount);
  }
  return sum;
}
/** True when every record on the page is older than 24 hours, so there is nothing more to read. */
export function pageIsOlderThanADay(records: PaymentRecord[], nowMs: number): boolean {
  return records.length > 0 && records.every((r) => Date.parse(String(r.created_at ?? "")) <= nowMs - DAY_MS);
}
