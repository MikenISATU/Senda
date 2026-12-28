/**
 * Live check of the daily faucet refill on Stellar testnet.
 *
 * The same function the scheduled job calls (refillWallet in lib/server/refill.ts) is run against a
 * throw-away wallet made here, never against Senda's real faucet wallet. Uses free test money only.
 *
 * Run: pnpm test:live
 */
import { Asset, BASE_FEE, Horizon, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { beforeAll, describe, expect, it } from "vitest";
import { REFILL_MEMO } from "@/lib/refill";
import { refillWallet } from "@/lib/server/refill";
import { toStroops } from "@/lib/stellar/amount";

const HORIZON = "https://horizon-testnet.stellar.org";
const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const server = new Horizon.Server(HORIZON);
const wallet = Keypair.random();
const U = 10_000_000n;

const balances = async () => {
  const a = await server.loadAccount(wallet.publicKey());
  const usdc = a.balances.find((b) => "asset_code" in b && b.asset_code === "USDC");
  const xlm = a.balances.find((b) => b.asset_type === "native");
  return { usdc: toStroops(usdc?.balance ?? "0"), xlm: toStroops(xlm?.balance ?? "0") };
};

describe("daily faucet refill, on testnet", () => {
  beforeAll(async () => {
    const res = await fetch(`https://friendbot.stellar.org/?addr=${wallet.publicKey()}`);
    if (!res.ok) throw new Error("Friendbot did not fund the stand-in wallet");
    const a = await server.loadAccount(wallet.publicKey());
    const tx = new TransactionBuilder(a, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }).setTimeout(120).addOperation(Operation.changeTrust({ asset: USDC })).build();
    tx.sign(wallet);
    await server.submitTransaction(tx);
  });

  // Buy when under 100 USDC, at most 50 USDC a day, never top up XLM by itself.
  const rules = { belowUsdc: 100n * U, dailyUsdc: 50n * U, belowXlm: 0n };

  it("buys exactly the daily amount, delivers it to the wallet, and closes the helper account into it", async () => {
    const before = await balances();
    const r = await refillWallet(wallet.publicKey(), rules);
    expect(r.ran).toBe(true);
    expect(r.hash).toMatch(/^[0-9a-f]{64}$/);
    const after = await balances();
    expect(after.usdc - before.usdc).toBe(50n * U);
    expect(r.boughtUsdc).toBe("50");
    // The helper started with 10,000 XLM. What it did not spend on the swap came to the wallet.
    expect(after.xlm - before.xlm).toBeGreaterThan(9_000n * U);
    expect(after.xlm - before.xlm).toBeLessThan(10_000n * U);

    const tx = await server.transactions().transaction(r.hash!).call();
    expect(tx.memo).toBe(REFILL_MEMO);
    expect(tx.source_account).not.toBe(wallet.publicKey());
    // The wallet signed nothing: it only received.
    expect(tx.signatures).toHaveLength(1);
    // The helper account is gone.
    await expect(server.loadAccount(tx.source_account)).rejects.toBeTruthy();
  });

  it("buys nothing more the same day, although the wallet is still under the set amount", async () => {
    const before = await balances();
    expect(before.usdc).toBeLessThan(rules.belowUsdc);
    const r = await refillWallet(wallet.publicKey(), rules);
    expect(r.ran).toBe(false);
    expect(r.why).toBe("USDC is low, but today's refill limit is already used.");
    expect(await balances()).toEqual(before);
  });

  it("buys the rest when the day's limit is raised, and no more than that", async () => {
    const before = await balances();
    const r = await refillWallet(wallet.publicKey(), { ...rules, dailyUsdc: 80n * U });
    expect(r.ran).toBe(true);
    expect((await balances()).usdc - before.usdc).toBe(30n * U);
  });

  it("leaves a wallet that has enough alone", async () => {
    const before = await balances();
    const r = await refillWallet(wallet.publicKey(), { belowUsdc: 10n * U, dailyUsdc: 50n * U, belowXlm: 0n });
    expect(r).toMatchObject({ ran: false, why: "The wallet has enough of both." });
    expect(await balances()).toEqual(before);
  });

  it("brings in XLM alone when only XLM is under its set amount", async () => {
    const before = await balances();
    const r = await refillWallet(wallet.publicKey(), { belowUsdc: 10n * U, dailyUsdc: 50n * U, belowXlm: 1_000_000n * U });
    expect(r.ran).toBe(true);
    const after = await balances();
    expect(after.usdc).toBe(before.usdc);
    expect(after.xlm - before.xlm).toBeGreaterThan(9_990n * U);
  });

  it("refuses a wallet that does not exist", async () => {
    expect(await refillWallet(Keypair.random().publicKey(), rules)).toMatchObject({ ran: false, why: "The faucet wallet does not exist on the test network yet." });
  });
});
