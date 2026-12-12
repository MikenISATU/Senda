import { beforeAll, describe, expect, it } from "vitest";
import { Account, Address, Asset, Keypair, Networks, Operation, StrKey, TransactionBuilder, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { randomBytes } from "node:crypto";

beforeAll(() => {
  process.env.STELLAR_NETWORK = "testnet";
});

const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5").contractId(Networks.TESTNET);
const contract = () => StrKey.encodeContract(randomBytes(32));
const wallet = Keypair.random().publicKey();
const escrow = contract();
const AMOUNT = 300_0000000n; // 300 USDC

type Call = { contract: string; fn: string; args?: xdr.ScVal[]; subs?: Call[] };
const args = (c: Call) => new xdr.InvokeContractArgs({ contractAddress: new Address(c.contract).toScAddress(), functionName: c.fn, args: c.args ?? [] });
const invocation = (c: Call): xdr.SorobanAuthorizedInvocation =>
  new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(args(c)), subInvocations: (c.subs ?? []).map(invocation) });
const transfer = (from: string, to: string, amount: bigint, token = USDC): Call =>
  ({ contract: token, fn: "transfer", args: [new Address(from).toScVal(), new Address(to).toScVal(), nativeToScVal(amount, { type: "i128" })] });

/** What a third party (the escrow API) could hand back: a contract call plus what the signer authorizes. */
function built(source: string, root: Call, o: { fee?: string; extraOp?: boolean } = {}) {
  const b = new TransactionBuilder(new Account(source, "7"), { fee: o.fee ?? "250000", networkPassphrase: Networks.TESTNET }).setTimeout(180).addOperation(
    Operation.invokeHostFunction({
      func: xdr.HostFunction.hostFunctionTypeInvokeContract(args(root)),
      auth: [new xdr.SorobanAuthorizationEntry({ credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(), rootInvocation: invocation(root) })],
    }),
  );
  if (o.extraOp) b.addOperation(Operation.payment({ destination: Keypair.random().publicKey(), asset: Asset.native(), amount: "500" }));
  return b.build().toXDR();
}

async function check(xdrText: string, o: { step: "deploy" | "fund" | "action"; contractId?: string | null; fundStroops?: bigint; asset?: "XLM" | "USDC" }) {
  const { assertSafeEscrowTx, parseEscrowTx } = await import("@/lib/server/trustless");
  return assertSafeEscrowTx(parseEscrowTx(xdrText), { wallet, ...o });
}

describe("milestone escrow: what Senda will ask a person to sign", () => {
  it("accepts funding that moves exactly the agreed USDC into this job's escrow", async () => {
    const tx = built(wallet, { contract: escrow, fn: "fund_escrow", subs: [transfer(wallet, escrow, AMOUNT)] });
    await expect(check(tx, { step: "fund", contractId: escrow, fundStroops: AMOUNT })).resolves.toBeUndefined();
  });

  it("an XLM job is funded in XLM only, and a USDC job in USDC only", async () => {
    const XLM = Asset.native().contractId(Networks.TESTNET);
    const inXlm = built(wallet, { contract: escrow, fn: "fund_escrow", subs: [transfer(wallet, escrow, AMOUNT, XLM)] });
    await expect(check(inXlm, { step: "fund", contractId: escrow, fundStroops: AMOUNT, asset: "XLM" })).resolves.toBeUndefined();
    // The same XLM transfer is refused for a USDC job, and a USDC transfer is refused for an XLM job.
    await expect(check(inXlm, { step: "fund", contractId: escrow, fundStroops: AMOUNT })).rejects.toThrow(/unexpected token movement/);
    const inUsdc = built(wallet, { contract: escrow, fn: "fund_escrow", subs: [transfer(wallet, escrow, AMOUNT)] });
    await expect(check(inUsdc, { step: "fund", contractId: escrow, fundStroops: AMOUNT, asset: "XLM" })).rejects.toThrow(/unexpected token movement/);
    // On an XLM job, a step that should move no money still may not move XLM.
    const sneaky = built(wallet, { contract: escrow, fn: "approve_milestone", subs: [transfer(wallet, Keypair.random().publicKey(), 1n, XLM)] });
    await expect(check(sneaky, { step: "action", contractId: escrow, asset: "XLM" })).rejects.toThrow(/unexpected token movement/);
  });

  it("refuses funding with a different amount, a different destination or a second transfer", async () => {
    const more = built(wallet, { contract: escrow, fn: "fund_escrow", subs: [transfer(wallet, escrow, AMOUNT + 1n)] });
    await expect(check(more, { step: "fund", contractId: escrow, fundStroops: AMOUNT })).rejects.toThrow(/amount differs/);
    const elsewhere = built(wallet, { contract: escrow, fn: "fund_escrow", subs: [transfer(wallet, Keypair.random().publicKey(), AMOUNT)] });
    await expect(check(elsewhere, { step: "fund", contractId: escrow, fundStroops: AMOUNT })).rejects.toThrow(/does not go into this job/);
    const twice = built(wallet, { contract: escrow, fn: "fund_escrow", subs: [transfer(wallet, escrow, AMOUNT), transfer(wallet, escrow, AMOUNT)] });
    await expect(check(twice, { step: "fund", contractId: escrow, fundStroops: AMOUNT })).rejects.toThrow(/funding transfer missing/);
    const none = built(wallet, { contract: escrow, fn: "fund_escrow" });
    await expect(check(none, { step: "fund", contractId: escrow, fundStroops: AMOUNT })).rejects.toThrow(/funding transfer missing/);
  });

  it("refuses any token movement on steps that should move none of the signer's money", async () => {
    const sneaky = built(wallet, { contract: escrow, fn: "approve_milestone", subs: [transfer(wallet, Keypair.random().publicKey(), 1n)] });
    await expect(check(sneaky, { step: "action", contractId: escrow })).rejects.toThrow(/unexpected token movement/);
    const factory = contract();
    const deploy = built(wallet, { contract: factory, fn: "deploy", subs: [{ contract: USDC, fn: "approve", args: [] }] });
    await expect(check(deploy, { step: "deploy" })).rejects.toThrow(/unexpected token movement/);
    const otherToken = built(wallet, { contract: escrow, fn: "release", subs: [{ contract: contract(), fn: "transfer_from" }] });
    await expect(check(otherToken, { step: "action", contractId: escrow })).rejects.toThrow(/unexpected token movement/);
  });

  it("accepts ordinary deploy and milestone steps", async () => {
    const factory = contract();
    await expect(check(built(wallet, { contract: factory, fn: "deploy" }), { step: "deploy" })).resolves.toBeUndefined();
    await expect(check(built(wallet, { contract: escrow, fn: "change_milestone_status" }), { step: "action", contractId: escrow })).resolves.toBeUndefined();
  });

  it("refuses a call to another contract, another wallet, extra operations or a huge fee", async () => {
    await expect(check(built(wallet, { contract: contract(), fn: "release" }), { step: "action", contractId: escrow })).rejects.toThrow(/different contract/);
    await expect(check(built(Keypair.random().publicKey(), { contract: escrow, fn: "release" }), { step: "action", contractId: escrow })).rejects.toThrow(/wrong source wallet/);
    await expect(check(built(wallet, { contract: escrow, fn: "release" }, { extraOp: true }), { step: "action", contractId: escrow })).rejects.toThrow(/more than one operation/);
    await expect(check(built(wallet, { contract: escrow, fn: "release" }, { fee: "500000000" }), { step: "action", contractId: escrow })).rejects.toThrow(/fee too high/);
    await expect(check(built(wallet, { contract: escrow, fn: "release" }), { step: "action", contractId: null })).rejects.toThrow(/escrow contract unknown/);
  });

  it("refuses anything that is not a readable Stellar transaction", async () => {
    const { parseEscrowTx } = await import("@/lib/server/trustless");
    expect(() => parseEscrowTx("not-xdr")).toThrow(/will not ask you to sign/);
  });

  it("sends the escrow fee as a whole percent, rounded down, because the service refuses fractions", async () => {
    const { escrowFeePercent } = await import("@/lib/server/trustless");
    expect(escrowFeePercent(250)).toBe(2); // Senda's 2.5% becomes 2% on milestone jobs
    expect(escrowFeePercent(300)).toBe(3);
    expect(escrowFeePercent(50)).toBe(0);
    expect(escrowFeePercent(0)).toBe(0);
    expect(escrowFeePercent(Number.NaN)).toBe(0);
    for (const bps of [1, 99, 250, 999, 12345]) expect(Number.isInteger(escrowFeePercent(bps))).toBe(true);
  });

  it("works out the job status from the escrow", async () => {
    const { jobStatusFor } = await import("@/lib/server/trustless");
    const m = (o: Partial<{ released: boolean; disputed: boolean; resolved: boolean }>) => ({ index: 0, description: "", amount: "1", status: "pending", evidence: "", approved: false, released: false, disputed: false, resolved: false, disputeReason: "", ...o });
    const s = (milestones: ReturnType<typeof m>[]) => ({ balance: "0", platformFee: 2, mismatch: null, milestones });
    expect(jobStatusFor(s([m({}), m({ released: true })]))).toBe("IN_PROGRESS");
    expect(jobStatusFor(s([m({ disputed: true }), m({ released: true })]))).toBe("DISPUTED");
    expect(jobStatusFor(s([m({ released: true }), m({ released: true })]))).toBe("PAID");
    expect(jobStatusFor(s([m({ resolved: true }), m({ released: true })]))).toBe("RESOLVED");
  });
});
