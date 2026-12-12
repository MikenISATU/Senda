/**
 * Live checks for the Stellar ecosystem tools Senda builds on, and for its test swap pool.
 *
 *   Reflector (price oracle): read on testnet with the same server code the
 *   app uses. Needs nothing.
 *
 *   Test swap pool: a swap each way on testnet at the live market price, built
 *   and checked by the same server code the app uses, with a throw-away pool
 *   wallet. Needs nothing.
 *
 *   Trustless Work (milestone escrow): a whole milestone job on testnet, each
 *   step built by their API, checked by Senda's guard, signed like the app
 *   signs, and confirmed on Stellar. Needs TRUSTLESS_WORK_API_KEY, the
 *   TRUSTLESS_WORK_* addresses from .env.example, and LIVE_USDC_FUNDER_SECRET
 *   (any wallet holding 3 test USDC). Skipped without them.
 *
 * Run: pnpm test:live
 * Uses free test money only.
 */
import { randomUUID } from "node:crypto";
import { Keypair, type Transaction } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { deskPrices, deskRate, deskReceive, readDeskTx, withinMarket } from "@/lib/server/desk";
import { getPrices } from "@/lib/server/oracle";
import { marketCheck, quoteSwap } from "@/lib/server/swap";
import {
  assertSafeEscrowTx, buildDeliver, buildDeploy, buildDispute, buildFund, buildRelease, jobStatusFor, parseEscrowTx, readEscrow, submitTrustless, tokenBalance, twConfig, type EscrowStep,
} from "@/lib/server/trustless";
import { valueIn } from "@/lib/prices";
import { getBalances } from "@/lib/stellar/account";
import { toStroops } from "@/lib/stellar/amount";
import { asset, network } from "@/lib/stellar/network";
import { attachSignature, buildChangeTrustTx, buildDeskSwapTx, buildPaymentTx, buildSwapTx, submitClassic } from "@/lib/stellar/tx";

async function fresh(): Promise<Keypair> {
  const kp = Keypair.random();
  for (let i = 0; i < 3; i++) {
    const r = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
    if (r.ok) return kp;
    await new Promise((res) => setTimeout(res, 2000));
  }
  throw new Error("Friendbot did not fund the test wallet");
}

/** Sign exactly like the app: a raw signature over the hash, verified by attachSignature. */
const sign = (tx: Transaction, kp: Keypair) => attachSignature(tx.toXDR(), kp.publicKey(), `0x${Buffer.from(kp.sign(tx.hash())).toString("hex")}`);

describe("live testnet: Reflector price oracle", () => {
  it("reads fresh XLM and USDC prices in US dollars", async () => {
    const p = await getPrices(true);
    expect(p, "oracle configured").toBeTruthy();
    expect(p!.stale).toBe(false);
    expect(Number(p!.usd.XLM)).toBeGreaterThan(0);
    // A dollar stablecoin should be worth about a dollar.
    expect(Number(p!.usd.USDC)).toBeGreaterThan(0.9);
    expect(Number(p!.usd.USDC)).toBeLessThan(1.1);
    expect(Date.now() - Date.parse(p!.updatedAt!)).toBeLessThan(30 * 60_000);
    console.log(`Reflector: 1 XLM = $${p!.usd.XLM}, 1 USDC = $${p!.usd.USDC}, updated ${p!.updatedAt}, other currencies: ${Object.keys(p!.fiat).join(", ") || "none"}`);
  });

  it("values money in another currency the oracle lists", async () => {
    const p = (await getPrices())!;
    const code = Object.keys(p.fiat)[0];
    if (!code) return; // the exchange-rate feed is optional
    const usd = valueIn(p, "USDC", 100)!;
    const other = valueIn(p, "USDC", 100, code)!;
    expect(other).toBeGreaterThan(0);
    expect(other / usd).toBeCloseTo(1 / Number(p.fiat[code]), 6);
  });

  it("compares a real exchange quote with the market price", async () => {
    const q = await quoteSwap("XLM", "10");
    const m = await marketCheck(q);
    expect(m).toBeTruthy();
    expect(Number(m!.rate)).toBeGreaterThan(0);
    expect(Number.isFinite(m!.gapPercent)).toBe(true);
    console.log(`Swap 10 XLM: exchange gives ${q.rate} USDC per XLM, market is ${m!.rate} (${m!.gapPercent}%${m!.warn ? ", warning shown" : ""})`);
  });
});

describe("live testnet: test swap pool (swaps at the live market price)", () => {
  it("swaps both ways for exactly the market amount, and only with the pool's signature", async () => {
    // A throw-away pool and a throw-away person, both made for this run.
    const [pool, person] = await Promise.all([fresh(), fresh()]);
    const n = network();
    const bal = async (a: string) => { const b = await getBalances(a); return { xlm: toStroops(b.xlm), usdc: toStroops(b.usdc ?? "0") }; };
    for (const kp of [pool, person]) expect((await submitClassic(sign(await buildChangeTrustTx(kp.publicKey(), asset("USDC")), kp))).status).toBe("confirmed");
    // The pool gets its test USDC from the test network's own exchange.
    const fill = await quoteSwap("XLM", "20");
    expect((await submitClassic(sign(await buildSwapTx(pool.publicKey(), { send: asset("XLM"), sendStroops: fill.send, receive: asset("USDC"), minReceiveStroops: fill.minReceive, path: fill.path }), pool))).status).toBe("confirmed");

    const prices = deskPrices(await getPrices(true));
    expect(prices, "a fresh market price").toBeTruthy();
    const check = (tx: Transaction) => readDeskTx(tx.toXDR(), person.publicKey(), pool.publicKey(), { passphrase: n.passphrase, usdcIssuer: n.usdcIssuer });

    // XLM to USDC.
    const send = toStroops("10");
    const receive = deskReceive(send, "XLM", prices!);
    const build = () => buildDeskSwapTx(person.publicKey(), pool.publicKey(), { send: asset("XLM"), sendStroops: send, receive: asset("USDC"), receiveStroops: receive });

    // Signed by the person only: the network fails the whole transaction and no money moves.
    const [p0, u0] = [await bal(pool.publicKey()), await bal(person.publicKey())];
    const alone = await submitClassic(sign(await build(), person));
    expect(alone.status).toBe("failed");
    expect(await bal(pool.publicKey())).toEqual(p0);
    expect((await bal(person.publicKey())).usdc).toBe(u0.usdc);

    // Signed by both, after the same checks the server runs before the pool signs.
    const tx = await build();
    const read = check(tx);
    expect(read).toEqual({ from: "XLM", to: "USDC", send, receive });
    expect(withinMarket(read, prices!)).toBe(true);
    const both = sign(tx, person);
    both.sign(pool);
    const done = await submitClassic(both);
    expect(done.status, "error" in done ? done.error : "").toBe("confirmed");
    const [p1, u1] = [await bal(pool.publicKey()), await bal(person.publicKey())];
    expect(u1.usdc - u0.usdc).toBe(receive);
    expect(p0.usdc - p1.usdc).toBe(receive);
    expect(p1.xlm - p0.xlm).toBe(send);

    // USDC back to XLM.
    const back = toStroops("1");
    const backReceive = deskReceive(back, "USDC", prices!);
    const tx2 = await buildDeskSwapTx(person.publicKey(), pool.publicKey(), { send: asset("USDC"), sendStroops: back, receive: asset("XLM"), receiveStroops: backReceive });
    expect(withinMarket(check(tx2), prices!)).toBe(true);
    const both2 = sign(tx2, person);
    both2.sign(pool);
    expect((await submitClassic(both2)).status).toBe("confirmed");
    const [p2, u2] = [await bal(pool.publicKey()), await bal(person.publicKey())];
    expect(u1.usdc - u2.usdc).toBe(back);
    expect(p2.usdc - p1.usdc).toBe(back);
    expect(p1.xlm - p2.xlm).toBe(backReceive);

    const market = await marketCheck(await quoteSwap("XLM", "10"));
    console.log(`Test swap pool: 10 XLM -> ${Number(receive) / 1e7} USDC and 1 USDC -> ${Number(backReceive) / 1e7} XLM, both exact at the ${prices!.source} price (1 XLM = ${deskRate("XLM", prices!)} USDC). The test exchange is ${market?.gapPercent}% away from that price. Tx ${done.hash}`);
  });
});

describe("live testnet: money held, read from the token contract", () => {
  it("matches the wallet's balance on Stellar for XLM and for USDC", async () => {
    // The same read tells a milestone job how much its escrow is holding.
    const kp = await fresh();
    expect((await submitClassic(sign(await buildChangeTrustTx(kp.publicKey(), asset("USDC")), kp))).status).toBe("confirmed");
    const fill = await quoteSwap("XLM", "5");
    expect((await submitClassic(sign(await buildSwapTx(kp.publicKey(), { send: asset("XLM"), sendStroops: fill.send, receive: asset("USDC"), minReceiveStroops: fill.minReceive, path: fill.path }), kp))).status).toBe("confirmed");
    const b = await getBalances(kp.publicKey());
    expect(await tokenBalance("XLM", kp.publicKey())).toBe(toStroops(b.xlm));
    expect(await tokenBalance("USDC", kp.publicKey())).toBe(toStroops(b.usdc!));
    expect(toStroops(b.usdc!)).toBeGreaterThan(0n);
    // A contract's holdings read the same way (an escrow is a contract).
    const escrow = process.env.SOROBAN_JOB_ESCROW_CONTRACT_ID;
    if (escrow) for (const code of ["XLM", "USDC"] as const) expect(await tokenBalance(code, escrow)).toBeGreaterThanOrEqual(0n);
  });
});

const twReady = !!process.env.TRUSTLESS_WORK_API_KEY && !!process.env.LIVE_USDC_FUNDER_SECRET;

describe.skipIf(!twReady)("live testnet: Trustless Work milestone escrow", () => {
  it("a two-milestone job: create, lock, deliver, approve and pay one, dispute the other", async () => {
    expect(twConfig(), "TRUSTLESS_WORK_* settings").toBeTruthy();
    const funder = Keypair.fromSecret(process.env.LIVE_USDC_FUNDER_SECRET!);
    const [client, freelancer] = await Promise.all([fresh(), fresh()]);
    const usdc = async (a: string) => toStroops((await getBalances(a)).usdc ?? "0");
    const classic = async (tx: Transaction, kp: Keypair) => expect((await submitClassic(sign(tx, kp))).status).toBe("confirmed");
    for (const kp of [client, freelancer]) await classic(await buildChangeTrustTx(kp.publicKey(), asset("USDC")), kp);
    await classic(await buildPaymentTx(funder.publicKey(), [{ destination: client.publicKey(), asset: asset("USDC"), stroops: toStroops("3") }]), funder);

    const terms = [{ description: "First draft", amount: "1" }, { description: "Final files", amount: "2" }];
    const log: string[] = [];
    /** Build -> guard -> sign -> submit, the same path a person's tap takes in the app. */
    const step = async (label: string, built: { unsignedXdr: string }, kp: Keypair, o: { step: EscrowStep; contractId?: string | null; fundStroops?: bigint }) => {
      const tx = parseEscrowTx(built.unsignedXdr);
      assertSafeEscrowTx(tx, { wallet: kp.publicKey(), ...o });
      const r = await submitTrustless(sign(tx, kp));
      log.push(`${label}: ${r.status} ${r.hash}`);
      expect(r.status, `${label} ${"error" in r ? r.error : ""}`).toBe("confirmed");
    };

    const deploy = await buildDeploy({ jobId: randomUUID(), title: "Senda live check", description: "Milestone job created by pnpm test:live", client: client.publicKey(), freelancer: freelancer.publicKey(), milestones: terms, platformFeePercent: 2 });
    expect(deploy.contractId, "escrow address returned with the unsigned transaction").toMatch(/^C[A-Z2-7]{55}$/);
    const contractId = deploy.contractId!;
    await step("create escrow", deploy, client, { step: "deploy" });
    await step("lock 3 USDC", await buildFund({ contractId, signer: client.publicKey(), amount: "3" }), client, { step: "fund", contractId, fundStroops: toStroops("3") });
    expect(await usdc(client.publicKey())).toBe(0n);

    await step("deliver milestone 1", await buildDeliver({ contractId, freelancer: freelancer.publicKey(), index: 0, evidence: "https://example.com/draft" }), freelancer, { step: "action", contractId });
    await step("approve and pay milestone 1", await buildRelease({ contractId, client: client.publicKey(), index: 0 }), client, { step: "action", contractId });
    const got = await usdc(freelancer.publicKey());
    // 1 USDC minus fees. The exact fee split is the escrow's to decide.
    expect(got).toBeGreaterThan(toStroops("0.9"));
    expect(got).toBeLessThanOrEqual(toStroops("1"));

    await step("dispute milestone 2", await buildDispute({ contractId, signer: freelancer.publicKey(), index: 1, reason: "Live check: testing the dispute freeze" }), freelancer, { step: "action", contractId });
    const state = await readEscrow({ contract_id: contractId, client_address: client.publicKey(), freelancer_address: freelancer.publicKey() }, terms);
    expect(state?.mismatch).toBeNull();
    expect(state?.milestones[0].released).toBe(true);
    expect(state?.milestones[0].evidence).toContain("example.com");
    expect(state?.milestones[1].disputed).toBe(true);
    expect(jobStatusFor(state!)).toBe("DISPUTED");
    console.log(`Trustless Work escrow ${contractId}\n${log.join("\n")}\nFreelancer received ${Number(got) / 1e7} USDC for a 1 USDC milestone.`);
  });
});
