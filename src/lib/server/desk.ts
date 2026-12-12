import "server-only";
import { Transaction, TransactionBuilder, type Asset, type Keypair } from "@stellar/stellar-sdk";
import type { PriceSheet } from "@/lib/prices";
import { getBalances } from "@/lib/stellar/account";
import { formatAmount, toStroops } from "@/lib/stellar/amount";
import { network, type AssetCode } from "@/lib/stellar/network";
import { env } from "./env";
import { treasury } from "./faucet";
import { getPrices } from "./oracle";
import { db } from "./supabase";

/**
 * Test-network swap pool.
 *
 * The test network's built-in exchange has only a few stray offers, so its
 * prices are far from the real market. On the test network Senda therefore
 * swaps XLM and USDC itself, at the live market price, from the same wallet
 * that runs the test-money faucet.
 *
 * How a swap works: one transaction with two payments. The user pays the
 * pool, the pool pays the user. Both happen or neither does. The user signs
 * in their own wallet; the server then adds the pool's signature.
 *
 * What the pool's key will sign, and nothing else:
 *   - only on the test network, never on mainnet;
 *   - only a transaction this server built and stored, with exactly those two
 *     payments, checked again from the stored bytes right before signing;
 *   - only when the pay-out is not above the live market price at that moment;
 *   - only inside the daily limits, and only while the pool keeps a reserve
 *     so the faucet still works.
 */

export const DESK_NAME = "Senda test swap pool";
/** The pay-out may be at most this far above the market price at the moment of signing (prices move while a person reads the review screen). */
export const DESK_PRICE_TOLERANCE_BPS = 200;
/** The pool only trades on a price published this recently. Stricter than what the app is willing to display. */
export const DESK_PRICE_MAX_AGE_SECONDS = 20 * 60;
/** A transaction the pool signs must stop being valid soon. */
const DESK_MAX_VALID_SECONDS = 600;

/** A plain-words reason the pool will not take part in a swap. Nothing has moved when this is thrown. */
export class DeskRefused extends Error {}

const P = 1_000_000_000_000n; // prices are whole numbers with 12 decimals
export type DeskPrices = { units: Record<AssetCode, bigint>; source: string };
export type DeskLimits = { userDailyUsd: number; totalDailyUsd: number; reserve: Record<AssetCode, bigint> };
export type DeskSwap = { from: AssetCode; to: AssetCode; send: bigint; receive: bigint };

export const otherSide = (c: AssetCode): AssetCode => (c === "XLM" ? "USDC" : "XLM");

/** "0.1240317" -> 124031700000n. Null for anything that is not a plain positive decimal. */
export function priceUnits(p: string | undefined | null): bigint | null {
  if (typeof p !== "string" || !/^\d{1,9}(\.\d{1,18})?$/.test(p)) return null;
  const [w, f = ""] = p.split(".");
  const v = BigInt(w) * P + BigInt(f.padEnd(12, "0").slice(0, 12));
  return v > 0n ? v : null;
}

/**
 * Prices the pool is willing to trade at. Null when there is no price from
 * the last 20 minutes, or when a price is so far from normal that the feed is
 * probably broken.
 */
export function deskPrices(sheet: PriceSheet | null | undefined, nowMs = Date.now()): DeskPrices | null {
  if (!sheet || sheet.stale || !sheet.updatedAt) return null;
  const age = (nowMs - Date.parse(sheet.updatedAt)) / 1000;
  if (!(age <= DESK_PRICE_MAX_AGE_SECONDS)) return null;
  const xlm = priceUnits(sheet.usd.XLM);
  const usdc = priceUnits(sheet.usd.USDC);
  if (xlm === null || usdc === null) return null;
  if (xlm < P / 200n || xlm > 20n * P) return null; // XLM outside $0.005 to $20
  if (usdc < (P * 95n) / 100n || usdc > (P * 105n) / 100n) return null; // a dollar coin not worth about a dollar
  return { units: { XLM: xlm, USDC: usdc }, source: sheet.source };
}

/** What the pool pays for `send` of `from`, rounded down to the smallest unit. */
export function deskReceive(send: bigint, from: AssetCode, p: DeskPrices): bigint {
  return (send * p.units[from]) / p.units[otherSide(from)];
}

/** US dollar value of an amount, for the daily limits. */
export function usdValue(stroops: bigint, code: AssetCode, p: DeskPrices): number {
  return Number((stroops * p.units[code]) / P) / 1e7;
}

/** How many `to` one `from` buys, as text with four decimals. */
export function deskRate(from: AssetCode, p: DeskPrices): string {
  return formatAmount((p.units[from] * 10_000_000n) / p.units[otherSide(from)], 4);
}

/** True when a pay-out is no more than the tolerance above the market price. */
export function withinMarket(s: DeskSwap, p: DeskPrices): boolean {
  const fair = deskReceive(s.send, s.from, p);
  return s.receive > 0n && s.receive <= (fair * BigInt(10_000 + DESK_PRICE_TOLERANCE_BPS)) / 10_000n;
}

function codeOf(a: Asset, usdcIssuer: string): AssetCode | null {
  if (a.isNative()) return "XLM";
  return a.getCode() === "USDC" && a.getIssuer() === usdcIssuer ? "USDC" : null;
}

/**
 * Reads a stored swap transaction and confirms it is exactly a pool swap:
 * the user pays the pool, the pool pays the user, nothing else. Throws
 * DeskRefused for anything different. This is the check that decides what
 * the pool's key may sign, so it reads the transaction bytes themselves and
 * trusts nothing saved next to them.
 */
export function readDeskTx(xdrText: string, user: string, pool: string, n: { passphrase: string; usdcIssuer: string }, nowSeconds = Date.now() / 1000): DeskSwap {
  const no = () => new DeskRefused("This is not a swap the pool can take part in. Nothing moved.");
  let tx: unknown;
  try { tx = TransactionBuilder.fromXDR(xdrText, n.passphrase); } catch { throw no(); }
  if (!(tx instanceof Transaction)) throw no();
  if (!user || !pool || user === pool || tx.source !== user) throw no();
  if (tx.memo.type !== "none") throw no();
  const maxTime = Number(tx.timeBounds?.maxTime ?? 0);
  if (!(maxTime > 0) || maxTime > nowSeconds + DESK_MAX_VALID_SECONDS) throw no();
  if (tx.operations.length !== 2) throw no();
  const [pay, payout] = tx.operations;
  if (pay.type !== "payment" || payout.type !== "payment") throw no();
  if ((pay.source !== undefined && pay.source !== user) || pay.destination !== pool) throw no();
  if (payout.source !== pool || payout.destination !== user) throw no();
  const from = codeOf(pay.asset, n.usdcIssuer);
  const to = codeOf(payout.asset, n.usdcIssuer);
  if (!from || !to || from === to) throw no();
  let send: bigint, receive: bigint;
  try { send = toStroops(pay.amount); receive = toStroops(payout.amount); } catch { throw no(); }
  if (send <= 0n || receive <= 0n) throw no();
  return { from, to, send, receive };
}

/** The pool's public address on the test network, for labelling activity. Null on mainnet or when no pool is set up. */
export function deskAddress(): string | null {
  if (!network().isTestnet) return null;
  const e = env();
  if (e.TREASURY_PUBLIC_ADDRESS) return e.TREASURY_PUBLIC_ADDRESS;
  try { return treasury()?.publicKey() ?? null; } catch { return null; }
}

function deskConfig(): { pool: Keypair; limits: DeskLimits } | null {
  if (!network().isTestnet) return null; // never on mainnet
  const e = env();
  if (!e.SWAP_DESK_ENABLED) return null;
  let pool: Keypair | null;
  try { pool = treasury(); } catch { return null; }
  if (!pool) return null;
  return {
    pool,
    limits: {
      userDailyUsd: e.SWAP_DESK_USER_DAILY_USD,
      totalDailyUsd: e.SWAP_DESK_DAILY_USD,
      reserve: { USDC: toStroops(e.SWAP_DESK_RESERVE_USDC.toFixed(7)), XLM: toStroops(e.SWAP_DESK_RESERVE_XLM.toFixed(7)) },
    },
  };
}

type UsedRow = { id: string; profile_id: string; usd: string | number | null };

/**
 * US dollars of pool swaps sent to the network since midnight UTC, for one
 * person and for everyone. A swap that failed does not count.
 */
async function usedToday(profileId: string, exceptIntentId?: string): Promise<{ user: number; total: number }> {
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  const { data, error } = await db()
    .from("tx_intents")
    .select("id, profile_id, usd:payload->>usdValue")
    .eq("payload->>desk", "true")
    .in("status", ["submitted", "confirmed"])
    .gte("submitted_at", since.toISOString())
    .limit(5000);
  if (error) throw new Error(error.message);
  let user = 0, total = 0;
  for (const r of (data ?? []) as unknown as UsedRow[]) {
    if (r.id === exceptIntentId) continue;
    const v = Number(r.usd);
    const usd = Number.isFinite(v) && v >= 0 ? v : Number.POSITIVE_INFINITY; // an unreadable row counts as "limit reached"
    total += usd;
    if (r.profile_id === profileId) user += usd;
  }
  return { user, total };
}

async function poolHas(pool: string, code: AssetCode): Promise<bigint> {
  const b = await getBalances(pool);
  const v = code === "XLM" ? b.xlmAvailable : b.usdc ?? "0";
  const [w, f = ""] = v.split(".");
  return toStroops(f ? `${w}.${f.slice(0, 7)}` : w);
}

const money = (n: number) => (Math.floor(Math.max(0, n) * 100) / 100).toFixed(2);

export type DeskQuote = DeskSwap & { rate: string; usd: number; source: string; userDailyUsd: number; leftUsd: number };
/** `reason` is shown to the person. It is null when there is simply no pool here (mainnet, or not set up). */
export type DeskOffer = { ok: true; quote: DeskQuote } | { ok: false; reason: string | null };

const FALLBACK = "This swap uses the test network's exchange instead, where prices can be far from the real market.";

/**
 * Can the pool do this swap right now, and at what price? Read-only. The
 * limits are checked again, strictly, at the moment the pool signs.
 */
export async function deskOffer(profileId: string, from: AssetCode, send: bigint): Promise<DeskOffer> {
  const cfg = deskConfig();
  if (!cfg) return { ok: false, reason: null };
  const prices = deskPrices(await getPrices().catch(() => null));
  if (!prices) return { ok: false, reason: `The live market price isn't available right now. ${FALLBACK}` };
  const to = otherSide(from);
  const receive = deskReceive(send, from, prices);
  if (receive <= 0n) return { ok: false, reason: `That amount is too small to swap at the market price. ${FALLBACK}` };
  const usd = usdValue(send, from, prices);
  const { userDailyUsd, totalDailyUsd, reserve } = cfg.limits;
  let used: { user: number; total: number };
  let has: bigint;
  try {
    [used, has] = await Promise.all([usedToday(profileId), poolHas(cfg.pool.publicKey(), to)]);
  } catch (e) {
    console.error("[desk] could not check limits", (e as Error).message);
    return { ok: false, reason: `Market-price swaps can't be checked right now. ${FALLBACK}` };
  }
  const left = userDailyUsd - used.user;
  if (left < 0.01) return { ok: false, reason: `You've used today's $${money(userDailyUsd)} of market-price swaps. It resets at midnight UTC. ${FALLBACK}` };
  if (usd > left) return { ok: false, reason: `Market-price swaps are limited to $${money(userDailyUsd)} a day for each person, and you have $${money(left)} left today. Try a smaller amount for the market price. ${FALLBACK}` };
  if (used.total + usd > totalDailyUsd) return { ok: false, reason: `Today's budget for market-price swaps is used up. It resets at midnight UTC. ${FALLBACK}` };
  if (has - receive < reserve[to]) return { ok: false, reason: `The test swap pool is low on ${to} right now. ${FALLBACK}` };
  return { ok: true, quote: { from, to, send, receive, rate: deskRate(from, prices), usd, source: prices.source, userDailyUsd, leftUsd: left } };
}

export function isDeskIntent(payload: Record<string, unknown> | null | undefined): boolean {
  return payload?.desk === true;
}

/**
 * Adds the pool's signature to a swap the user has already signed. Called
 * once per swap, after the swap has been marked as sent, so the limits below
 * count it. Throws DeskRefused (nothing moved, nothing signed) unless every
 * check passes.
 */
export async function cosignDeskSwap(intent: { id: string; profile_id: string; source_address: string; xdr: string; tx_hash: string }, signed: Transaction): Promise<void> {
  const cfg = deskConfig();
  if (!cfg) throw new DeskRefused("Market-price swaps are turned off right now. Nothing moved.");
  const n = network();
  const swap = readDeskTx(intent.xdr, intent.source_address, cfg.pool.publicKey(), { passphrase: n.passphrase, usdcIssuer: n.usdcIssuer });
  // The transaction about to be signed must be the stored one, byte for byte.
  const stored = TransactionBuilder.fromXDR(intent.xdr, n.passphrase) as Transaction;
  const hash = Buffer.from(signed.hash()).toString("hex");
  if (hash !== intent.tx_hash || hash !== Buffer.from(stored.hash()).toString("hex")) throw new DeskRefused("The swap changed before it was sent. Nothing moved.");

  const prices = deskPrices(await getPrices().catch(() => null));
  if (!prices) throw new DeskRefused("The live market price isn't available right now. Nothing moved. Please try again.");
  if (!withinMarket(swap, prices)) throw new DeskRefused("The price moved before you confirmed. Nothing moved. Please try again.");

  const usd = usdValue(swap.send, swap.from, prices);
  const used = await usedToday(intent.profile_id, intent.id);
  if (used.user + usd > cfg.limits.userDailyUsd + 0.005) throw new DeskRefused(`That goes over today's limit of $${money(cfg.limits.userDailyUsd)} for market-price swaps. Nothing moved.`);
  if (used.total + usd > cfg.limits.totalDailyUsd + 0.005) throw new DeskRefused("Today's budget for market-price swaps is used up. Nothing moved.");
  if ((await poolHas(cfg.pool.publicKey(), swap.to)) - swap.receive < cfg.limits.reserve[swap.to]) throw new DeskRefused(`The test swap pool is low on ${swap.to} right now. Nothing moved.`);

  signed.sign(cfg.pool);
}
