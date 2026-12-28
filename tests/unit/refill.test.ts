/**
 * The daily refill of the test faucet wallet: when it buys, how much, and how earlier refills are counted.
 * The run against the test network itself is in tests/live/refill.live.test.ts.
 */
import { describe, expect, it, vi } from "vitest";
import { boughtSince, chooseSwap, pageIsOlderThanADay, planRefill, REFILL_MEMO, type RefillSettings } from "@/lib/refill";

const U = 10_000_000n; // one whole XLM or USDC
const rules: RefillSettings = { belowUsdc: 2_000n * U, dailyUsdc: 10_000n * U, belowXlm: 1_000n * U };

describe("what a refill run decides", () => {
  it("does nothing while the wallet has enough of both", () => {
    expect(planRefill({ usdc: 2_000n * U, xlm: 1_000n * U, boughtToday: 0n }, rules)).toEqual({ buyUsdc: 0n, topUpXlm: false, why: "The wallet has enough of both." });
  });
  it("buys the daily amount when USDC is under the set amount", () => {
    const p = planRefill({ usdc: 777n * U, xlm: 2_160n * U, boughtToday: 0n }, rules);
    expect(p.buyUsdc).toBe(10_000n * U);
    expect(p.topUpXlm).toBe(false);
  });
  it("buys only what is left of the day's limit", () => {
    expect(planRefill({ usdc: 10n * U, xlm: 5_000n * U, boughtToday: 9_000n * U }, rules).buyUsdc).toBe(1_000n * U);
  });
  it("buys nothing more once the day's limit is used, however low the wallet is", () => {
    const p = planRefill({ usdc: 0n, xlm: 5_000n * U, boughtToday: 10_000n * U }, rules);
    expect(p).toEqual({ buyUsdc: 0n, topUpXlm: false, why: "USDC is low, but today's refill limit is already used." });
    expect(planRefill({ usdc: 0n, xlm: 5_000n * U, boughtToday: 12_000n * U }, rules).buyUsdc).toBe(0n);
  });
  it("brings in XLM when XLM alone is low", () => {
    expect(planRefill({ usdc: 5_000n * U, xlm: 999n * U, boughtToday: 0n }, rules)).toEqual({ buyUsdc: 0n, topUpXlm: true, why: "XLM is under the set amount." });
  });
  it("treats the set amount itself as enough", () => {
    expect(planRefill({ usdc: 2_000n * U - 1n, xlm: 1_000n * U, boughtToday: 0n }, rules).buyUsdc).toBe(10_000n * U);
    expect(planRefill({ usdc: 2_000n * U, xlm: 1_000n * U - 1n, boughtToday: 0n }, rules).topUpXlm).toBe(true);
  });
});

describe("how the USDC is bought", () => {
  const budget = 9_990n * U;
  it("receives the exact amount when the budget covers it, paying at most 2% over the quote", () => {
    expect(chooseSwap(10_000n * U, budget, { costXlm: 6_266n * U, forBudgetUsdc: 15_900n * U })).toEqual({ kind: "receive", usdc: 10_000n * U, maxXlm: 6_266n * U + (6_266n * U * 2n) / 100n });
  });
  it("spends the whole budget for less when the exact amount costs too much, accepting at most 2% under the quote", () => {
    expect(chooseSwap(10_000n * U, budget, { costXlm: 20_000n * U, forBudgetUsdc: 5_000n * U })).toEqual({ kind: "send", xlm: budget, minUsdc: 4_900n * U });
  });
  it("does not use the exact amount when its price plus the 2% would pass the budget", () => {
    // 9,900 XLM plus 2% is 10,098: over the 9,990 budget.
    expect(chooseSwap(10_000n * U, budget, { costXlm: 9_900n * U, forBudgetUsdc: 9_950n * U })).toEqual({ kind: "send", xlm: budget, minUsdc: 9_950n * U - (9_950n * U * 2n) / 100n });
  });
  it("never plans to receive more than was asked for", () => {
    // No price for the exact amount, and the whole budget would bring more than the limit: buy nothing.
    expect(chooseSwap(10_000n * U, budget, { costXlm: null, forBudgetUsdc: 15_900n * U })).toBeNull();
  });
  it("buys nothing when the exchange has no offer, or nothing is wanted", () => {
    expect(chooseSwap(10_000n * U, budget, { costXlm: null, forBudgetUsdc: null })).toBeNull();
    expect(chooseSwap(10_000n * U, budget, { costXlm: 0n, forBudgetUsdc: 0n })).toBeNull();
    expect(chooseSwap(0n, budget, { costXlm: 1n, forBudgetUsdc: 1n })).toBeNull();
  });
});

describe("counting what was already bought in the last 24 hours", () => {
  const wallet = "GAJFQEBCRMK6REOVYEJRJKFFX3E5AONAO4M5HPL3SVPVQ7HLG5FYYNCO";
  const issuer = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
  const now = Date.parse("2026-12-29T19:00:00Z");
  const refill = (over: Record<string, unknown> = {}) => ({
    type: "path_payment_strict_receive", transaction_successful: true, to: wallet, asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: issuer,
    amount: "10000.0000000", created_at: "2026-12-29T03:00:00Z", transaction_attr: { memo_type: "text", memo: REFILL_MEMO }, ...over,
  });

  it("adds up refills of both kinds", () => {
    expect(boughtSince([refill(), refill({ type: "path_payment_strict_send", amount: "250.5" })], wallet, issuer, now)).toBe(10_250n * U + 5_000_000n);
  });
  it("leaves out anything that is not a refill", () => {
    const others = [
      refill({ transaction_attr: { memo_type: "text", memo: "hello" } }), // a person's swap into the wallet
      refill({ transaction_attr: { memo_type: "none" } }),
      refill({ transaction_attr: undefined }),
      refill({ type: "payment" }), // an ordinary payment
      refill({ to: "GD3SXKJ6EW5PEZZUBHVXHFUJS3RQLQ7UE4XBVQUESDWB3LNWYFVQ4DOA" }), // sent by the wallet, not to it
      refill({ asset_issuer: "GD3SXKJ6EW5PEZZUBHVXHFUJS3RQLQ7UE4XBVQUESDWB3LNWYFVQ4DOA" }), // a look-alike coin
      refill({ asset_code: "EURC" }),
      refill({ transaction_successful: false }),
      refill({ amount: "not a number" }),
    ];
    expect(boughtSince(others, wallet, issuer, now)).toBe(0n);
  });
  it("counts the last 24 hours only", () => {
    expect(boughtSince([refill({ created_at: "2026-12-28T19:00:01Z" })], wallet, issuer, now)).toBe(10_000n * U);
    expect(boughtSince([refill({ created_at: "2026-12-28T19:00:00Z" })], wallet, issuer, now)).toBe(0n);
    expect(boughtSince([refill({ created_at: "2026-12-27T03:00:00Z" })], wallet, issuer, now)).toBe(0n);
  });
  it("also reads the transaction when the records carry it under its other name", () => {
    expect(boughtSince([refill({ transaction_attr: undefined, transaction: { memo_type: "text", memo: REFILL_MEMO } })], wallet, issuer, now)).toBe(10_000n * U);
  });
  it("knows when a page of records is entirely older than a day", () => {
    expect(pageIsOlderThanADay([refill({ created_at: "2026-12-27T03:00:00Z" })], now)).toBe(true);
    expect(pageIsOlderThanADay([refill({ created_at: "2026-12-27T03:00:00Z" }), refill()], now)).toBe(false);
    expect(pageIsOlderThanADay([], now)).toBe(false);
  });
});

describe("the scheduled address", () => {
  it("is refused without the scheduler's secret, and the refill is not started", async () => {
    const refillTreasury = vi.fn(async () => ({ ran: false, why: "x" }));
    vi.doMock("@/lib/server/refill", () => ({ refillTreasury }));
    vi.doMock("@/lib/server/env", () => ({ env: () => ({ CRON_SECRET: "right-secret-value" }), ConfigError: class extends Error {} }));
    const { GET } = await import("@/app/api/cron/refill/route");
    const { NextRequest } = await import("next/server");
    const none = await GET(new NextRequest("https://senda.test/api/cron/refill"), { params: Promise.resolve({}) } as never);
    const wrong = await GET(new NextRequest("https://senda.test/api/cron/refill", { headers: { authorization: "Bearer wrong-secret-value" } }), { params: Promise.resolve({}) } as never);
    expect(none.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(refillTreasury).not.toHaveBeenCalled();
    const right = await GET(new NextRequest("https://senda.test/api/cron/refill", { headers: { authorization: "Bearer right-secret-value" } }), { params: Promise.resolve({}) } as never);
    expect(right.status).toBe(200);
    expect(refillTreasury).toHaveBeenCalledTimes(1);
    vi.doUnmock("@/lib/server/refill"); vi.doUnmock("@/lib/server/env");
  });
});
