/**
 * Live checks for the two Stellar ecosystem tools Senda builds on.
 *
 *   Reflector (price oracle): read on testnet with the same server code the
 *   app uses. Needs nothing.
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
import { getPrices } from "@/lib/server/oracle";
import { marketCheck, quoteSwap } from "@/lib/server/swap";
import {
  assertSafeEscrowTx, buildDeliver, buildDeploy, buildDispute, buildFund, buildRelease, jobStatusFor, parseEscrowTx, readEscrow, submitTrustless, twConfig, type EscrowStep,
} from "@/lib/server/trustless";
import { valueIn } from "@/lib/prices";
import { getBalances } from "@/lib/stellar/account";
import { toStroops } from "@/lib/stellar/amount";
import { asset } from "@/lib/stellar/network";
import { attachSignature, buildChangeTrustTx, buildPaymentTx, submitClassic } from "@/lib/stellar/tx";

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

    const deploy = await buildDeploy({ jobId: randomUUID(), title: "Senda live check", description: "Milestone job created by pnpm test:live", client: client.publicKey(), freelancer: freelancer.publicKey(), milestones: terms, platformFeePercent: 2.5 });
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
