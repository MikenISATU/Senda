import { beforeAll, describe, expect, it, vi } from "vitest";
import { Account, Asset, Keypair, Memo, Networks, Operation, TransactionBuilder, type Transaction, type xdr } from "@stellar/stellar-sdk";
import type { PriceSheet } from "@/lib/prices";
import { historyFromRecords } from "@/lib/stellar/account";

beforeAll(() => {
  process.env.STELLAR_NETWORK = "testnet";
});

const ISSUER = Keypair.random().publicKey();
const USDC = new Asset("USDC", ISSUER);
const XLM = Asset.native();
const N = { passphrase: Networks.TESTNET, usdcIssuer: ISSUER };
const user = Keypair.random();
const pool = Keypair.random();
const sheet = (xlm: string, usdc = "1", extra: Partial<PriceSheet> = {}): PriceSheet => ({ source: "Reflector", updatedAt: new Date().toISOString(), stale: false, usd: { XLM: xlm, USDC: usdc }, fiat: {}, ...extra });

function tx(ops: xdr.Operation[], o: { source?: string; timeout?: number; memo?: string } = {}) {
  const b = new TransactionBuilder(new Account(o.source ?? user.publicKey(), "7"), { fee: "1000", networkPassphrase: Networks.TESTNET }).setTimeout(o.timeout ?? 180);
  for (const op of ops) b.addOperation(op);
  if (o.memo) b.addMemo(Memo.text(o.memo));
  return b.build().toXDR();
}
const payIn = (amount = "10", asset: Asset = XLM) => Operation.payment({ destination: pool.publicKey(), asset, amount });
const payOut = (amount = "1.24", asset: Asset = USDC) => Operation.payment({ source: pool.publicKey(), destination: user.publicKey(), asset, amount });

describe("test swap pool: price", () => {
  it("pays exactly the market price, rounded down to the smallest unit", async () => {
    const { deskPrices, deskReceive, deskRate, usdValue } = await import("@/lib/server/desk");
    const p = deskPrices(sheet("0.1240317", "0.9998"))!;
    // 10 XLM * 0.1240317 / 0.9998 = 1.24056511302...
    expect(deskReceive(100_000_000n, "XLM", p)).toBe(12_405_651n);
    // 10 USDC * 0.9998 / 0.1240317 = 80.6084251...
    expect(deskReceive(100_000_000n, "USDC", p)).toBe(806_084_251n);
    expect(deskRate("XLM", p)).toBe("0.124");
    expect(deskRate("USDC", p)).toBe("8.0608");
    expect(usdValue(100_000_000n, "XLM", p)).toBeCloseTo(1.240317, 6);
    expect(usdValue(100_000_000n, "USDC", p)).toBeCloseTo(9.998, 6);
  });
  it("swapping there and back never gives more than you started with", async () => {
    const { deskPrices, deskReceive } = await import("@/lib/server/desk");
    const p = deskPrices(sheet("0.1240317", "1.0003"))!;
    for (const start of [10_000_000n, 12_345_678n, 999_999_999n, 250_000_000_000n]) {
      expect(deskReceive(deskReceive(start, "XLM", p), "USDC", p)).toBeLessThanOrEqual(start);
      expect(deskReceive(deskReceive(start, "USDC", p), "XLM", p)).toBeLessThanOrEqual(start);
    }
  });
  it("has no price when the feed is old, missing or far from normal", async () => {
    const { deskPrices, priceUnits } = await import("@/lib/server/desk");
    expect(deskPrices(null)).toBeNull();
    expect(deskPrices(sheet("0.12", "1", { stale: true }))).toBeNull();
    expect(deskPrices(sheet("0.12", "1", { updatedAt: null }))).toBeNull();
    expect(deskPrices(sheet("0.12", "1", { updatedAt: new Date(Date.now() - 19 * 60_000).toISOString() }))).not.toBeNull();
    expect(deskPrices(sheet("0.12", "1", { updatedAt: new Date(Date.now() - 21 * 60_000).toISOString() }))).toBeNull(); // still shown in the app, too old to trade on
    expect(deskPrices({ ...sheet("0.12"), usd: { XLM: "0.12" } })).toBeNull();
    expect(deskPrices(sheet("0", "1"))).toBeNull();
    expect(deskPrices(sheet("0.0001", "1"))).toBeNull(); // XLM at a hundredth of a cent: broken feed
    expect(deskPrices(sheet("500", "1"))).toBeNull();
    expect(deskPrices(sheet("0.12", "0.5"))).toBeNull(); // a dollar coin at 50 cents: broken feed
    expect(deskPrices(sheet("0.12", "1.5"))).toBeNull();
    expect(priceUnits("1e-7")).toBeNull();
    expect(priceUnits("-1")).toBeNull();
    expect(priceUnits("abc")).toBeNull();
    expect(priceUnits("0.5")).toBe(500_000_000_000n);
  });
  it("accepts a pay-out at the market price and refuses one above it", async () => {
    const { deskPrices, deskReceive, withinMarket } = await import("@/lib/server/desk");
    const p = deskPrices(sheet("0.124"))!;
    const fair = deskReceive(100_000_000n, "XLM", p);
    expect(withinMarket({ from: "XLM", to: "USDC", send: 100_000_000n, receive: fair }, p)).toBe(true);
    expect(withinMarket({ from: "XLM", to: "USDC", send: 100_000_000n, receive: (fair * 102n) / 100n }, p)).toBe(true); // the price may move a little while reviewing
    expect(withinMarket({ from: "XLM", to: "USDC", send: 100_000_000n, receive: (fair * 103n) / 100n }, p)).toBe(false);
    expect(withinMarket({ from: "XLM", to: "USDC", send: 100_000_000n, receive: fair * 10n }, p)).toBe(false);
    expect(withinMarket({ from: "XLM", to: "USDC", send: 100_000_000n, receive: 0n }, p)).toBe(false);
  });
});

describe("swap quotes sent to the form", () => {
  it("are plain numbers, also at a thousand and above", async () => {
    const { quoteAmounts } = await import("@/lib/server/swap");
    const { formatAmount } = await import("@/lib/stellar/amount");
    // 1,000 XLM on the test exchange once quoted 2,390 USDC, and the form failed on the comma.
    const a = quoteAmounts({ send: 10_000_000_000n, receive: 23_902_871_485n, minReceive: 23_663_842_770n });
    expect(a).toEqual({ send: "1000", receive: "2390.2871485", minReceive: "2366.384277" });
    for (const v of Object.values(a)) {
      expect(v).toMatch(/^\d+(\.\d+)?$/);
      expect(Number(v)).toBeGreaterThan(0);
      expect(() => formatAmount(v, 4)).not.toThrow();
    }
    expect(formatAmount(a.receive, 4)).toBe("2,390.2871");
    expect(quoteAmounts({ send: 12_345_678_900_000_000n, receive: 1n, minReceive: 1n })).toEqual({ send: "1234567890", receive: "0.0000001", minReceive: "0.0000001" });
  });
});

describe("test swap pool: what its key may sign", () => {
  const read = async (x: string, u = user.publicKey(), now?: number) => (await import("@/lib/server/desk")).readDeskTx(x, u, pool.publicKey(), N, now);

  it("accepts exactly: the user pays the pool, the pool pays the user", async () => {
    expect(await read(tx([payIn("10"), payOut("1.24")]))).toEqual({ from: "XLM", to: "USDC", send: 100_000_000n, receive: 12_400_000n });
    expect(await read(tx([payIn("5", USDC), payOut("40.3", XLM)]))).toEqual({ from: "USDC", to: "XLM", send: 50_000_000n, receive: 403_000_000n });
  });
  it("is built that way by the app", async () => {
    const { TransactionBuilder: TB } = await import("@stellar/stellar-sdk");
    const built = new TB(new Account(user.publicKey(), "7"), { fee: "1000", networkPassphrase: Networks.TESTNET }).setTimeout(180)
      .addOperation(Operation.payment({ destination: pool.publicKey(), asset: XLM, amount: "10.0000000" }))
      .addOperation(Operation.payment({ source: pool.publicKey(), destination: user.publicKey(), asset: USDC, amount: "1.2400000" }))
      .build();
    expect((await read(built.toXDR())).receive).toBe(12_400_000n);
  });

  const refused: [string, () => string, string?][] = [
    ["a third operation", () => tx([payIn(), payOut(), payOut("500")])],
    ["an extra payment out of the pool before the swap", () => tx([payOut("500"), payIn(), payOut()])],
    ["only a pay-out, with no pay-in", () => tx([payOut("500")])],
    ["a pay-in that also comes from the pool", () => tx([Operation.payment({ source: pool.publicKey(), destination: pool.publicKey(), asset: XLM, amount: "10" }), payOut()])],
    ["a pay-in to someone other than the pool", () => tx([Operation.payment({ destination: Keypair.random().publicKey(), asset: XLM, amount: "10" }), payOut()])],
    ["a pay-out to someone other than the user", () => tx([payIn(), Operation.payment({ source: pool.publicKey(), destination: Keypair.random().publicKey(), asset: USDC, amount: "1.24" })])],
    ["the same currency on both sides", () => tx([payIn("1", XLM), payOut("500", XLM)])],
    ["a look-alike USDC from another issuer paid in", () => tx([payIn("1000", new Asset("USDC", Keypair.random().publicKey())), payOut("8000", XLM)])],
    ["some other token paid in", () => tx([payIn("1000", new Asset("JUNK", Keypair.random().publicKey())), payOut("100", USDC)])],
    ["a pool operation that is not a payment (adding a signer)", () => tx([payIn(), Operation.setOptions({ source: pool.publicKey(), signer: { ed25519PublicKey: user.publicKey(), weight: 1 } })])],
    ["a pool operation that closes the pool's account", () => tx([payIn(), Operation.accountMerge({ source: pool.publicKey(), destination: user.publicKey() })])],
    ["a path payment out of the pool", () => tx([payIn(), Operation.pathPaymentStrictSend({ source: pool.publicKey(), sendAsset: USDC, sendAmount: "500", destination: user.publicKey(), destAsset: XLM, destMin: "1" })])],
    ["a memo", () => tx([payIn(), payOut()], { memo: "hi" })],
    ["a transaction that stays valid for a long time", () => tx([payIn(), payOut()], { timeout: 86_400 })],
    ["a transaction with no end time", () => tx([payIn(), payOut()], { timeout: 0 })],
    ["a transaction whose source is the pool", () => tx([payIn(), payOut()], { source: pool.publicKey() })],
    ["text that is not a transaction", () => "not-a-transaction"],
  ];
  for (const [name, make] of refused) {
    it(`refuses ${name}`, async () => {
      const { DeskRefused } = await import("@/lib/server/desk");
      await expect(read(make())).rejects.toBeInstanceOf(DeskRefused);
    });
  }
  it("refuses a swap built for a different user", async () => {
    const { DeskRefused } = await import("@/lib/server/desk");
    await expect(read(tx([payIn(), payOut()]), Keypair.random().publicKey())).rejects.toBeInstanceOf(DeskRefused);
  });
  it("refuses a fee-bump wrapper", async () => {
    const { DeskRefused } = await import("@/lib/server/desk");
    const inner = TransactionBuilder.fromXDR(tx([payIn(), payOut()]), Networks.TESTNET);
    (inner as Transaction).sign(user);
    const bump = TransactionBuilder.buildFeeBumpTransaction(user, "2000", inner as Transaction, Networks.TESTNET);
    await expect(read(bump.toXDR())).rejects.toBeInstanceOf(DeskRefused);
  });
  it("never signs on mainnet, even with a pool key present", async () => {
    const before = { net: process.env.STELLAR_NETWORK, key: process.env.FAUCET_TREASURY_SECRET };
    const mainnet = { STELLAR_HORIZON_URL: "https://horizon.example", STELLAR_RPC_URL: "https://rpc.example", STELLAR_USDC_ISSUER: ISSUER };
    Object.assign(process.env, mainnet);
    process.env.STELLAR_NETWORK = "mainnet";
    process.env.FAUCET_TREASURY_SECRET = pool.secret();
    vi.resetModules();
    try {
      const { cosignDeskSwap, deskOffer, deskAddress, DeskRefused } = await import("@/lib/server/desk");
      const { network } = await import("@/lib/stellar/network");
      expect(network().isTestnet).toBe(false);
      expect(deskAddress()).toBeNull();
      expect(await deskOffer("p", "XLM", 100_000_000n)).toEqual({ ok: false, reason: null });
      const t = TransactionBuilder.fromXDR(tx([payIn(), payOut()]), Networks.TESTNET) as Transaction;
      await expect(cosignDeskSwap({ id: "i", profile_id: "p", source_address: user.publicKey(), xdr: t.toXDR(), tx_hash: Buffer.from(t.hash()).toString("hex") }, t)).rejects.toBeInstanceOf(DeskRefused);
      expect(t.signatures).toHaveLength(0);
    } finally {
      process.env.STELLAR_NETWORK = before.net;
      for (const k of Object.keys(mainnet)) delete process.env[k];
      if (before.key === undefined) delete process.env.FAUCET_TREASURY_SECRET; else process.env.FAUCET_TREASURY_SECRET = before.key;
      vi.resetModules();
    }
  });
  it("is off when it is switched off, or when there is no pool key", async () => {
    const before = { on: process.env.SWAP_DESK_ENABLED, key: process.env.FAUCET_TREASURY_SECRET };
    try {
      delete process.env.FAUCET_TREASURY_SECRET;
      vi.resetModules();
      expect(await (await import("@/lib/server/desk")).deskOffer("p", "XLM", 100_000_000n)).toEqual({ ok: false, reason: null });
      process.env.FAUCET_TREASURY_SECRET = pool.secret();
      process.env.SWAP_DESK_ENABLED = "false";
      vi.resetModules();
      const d = await import("@/lib/server/desk");
      expect(await d.deskOffer("p", "XLM", 100_000_000n)).toEqual({ ok: false, reason: null });
      const t = TransactionBuilder.fromXDR(tx([payIn(), payOut()]), Networks.TESTNET) as Transaction;
      await expect(d.cosignDeskSwap({ id: "i", profile_id: "p", source_address: user.publicKey(), xdr: t.toXDR(), tx_hash: Buffer.from(t.hash()).toString("hex") }, t)).rejects.toBeInstanceOf(d.DeskRefused);
      expect(t.signatures).toHaveLength(0);
    } finally {
      if (before.on === undefined) delete process.env.SWAP_DESK_ENABLED; else process.env.SWAP_DESK_ENABLED = before.on;
      if (before.key === undefined) delete process.env.FAUCET_TREASURY_SECRET; else process.env.FAUCET_TREASURY_SECRET = before.key;
      vi.resetModules();
    }
  });
});

describe("test swap pool: wallet activity", () => {
  const ME = "GME", POOL = "GPOOL", FRIEND = "GFRIEND";
  const usdc = { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: ISSUER };
  const xlm = { asset_type: "native" };
  const pay = (id: string, hash: string, from: string, to: string, asset: Record<string, string>, amount: string) => ({ id, transaction_hash: hash, created_at: "2026-12-12T00:00:00Z", type: "payment", from, to, amount, ...asset });

  it("shows the two payments of a pool swap as one swap row", () => {
    const rows = historyFromRecords([pay("2", "txA", POOL, ME, usdc, "1.2400000"), pay("1", "txA", ME, POOL, xlm, "10.0000000")], ME, ISSUER, POOL);
    expect(rows).toEqual([{ id: "2", txHash: "txA", createdAt: "2026-12-12T00:00:00Z", type: "swap", direction: "in", asset: "USDC", amount: "1.2400000", counterparty: null, paid: "10 XLM" }]);
  });
  it("leaves test money from the faucet, and ordinary payments, as they were", () => {
    const rows = historyFromRecords([pay("3", "txB", POOL, ME, usdc, "2.0000000"), pay("4", "txC", ME, FRIEND, xlm, "5.0000000"), pay("5", "txD", FRIEND, ME, xlm, "1.0000000")], ME, ISSUER, POOL);
    expect(rows.map((r) => [r.type, r.direction, r.counterparty])).toEqual([["payment", "in", POOL], ["payment", "out", FRIEND], ["payment", "in", FRIEND]]);
  });
  it("keeps half a swap as a plain payment when the other half is on another page", () => {
    const rows = historyFromRecords([pay("1", "txA", ME, POOL, xlm, "10.0000000")], ME, ISSUER, POOL);
    expect(rows).toEqual([{ id: "1", txHash: "txA", createdAt: "2026-12-12T00:00:00Z", type: "payment", direction: "out", asset: "XLM", amount: "10.0000000", counterparty: POOL }]);
  });
  it("changes nothing when no pool is given", () => {
    const recs = [pay("2", "txA", POOL, ME, usdc, "1.2400000"), pay("1", "txA", ME, POOL, xlm, "10.0000000")];
    expect(historyFromRecords(recs, ME, ISSUER).map((r) => r.type)).toEqual(["payment", "payment"]);
  });
});
