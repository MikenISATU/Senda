import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { Contract, nativeToScVal, Operation, rpc, scValToNative, TransactionBuilder, xdr, type Transaction } from "@stellar/stellar-sdk";
import { fromStroops } from "@/lib/stellar/amount";
import { approvalHash, approvalIsSigned, parseApproval, readApproval, senderApproval, signApproval, withExpiry } from "@/lib/stellar/authEntry";
import { assetContractId, network, sorobanRpc, type AssetCode } from "@/lib/stellar/network";
import { buildContractCallTx, scAddress, simulateRead, TX_TIMEOUT_SECONDS, TxBuildError } from "@/lib/stellar/tx";
import { BPS_TOTAL, handleProblem, partsOf, tidyHandle, type Week1Handle, type Week1Post, type Week1Version } from "@/lib/week1";
import { env } from "./env";
import { bad, HttpError } from "./http";
import { db } from "./supabase";

/**
 * The Week 1 test page: real calls to the handle_registry and creator_pay contracts on testnet,
 * signed by the person's own wallet through the same prepare, review, sign, submit steps as every payment.
 *
 * It is off unless WEEK1_TEST_ENABLED=true, and it never runs on mainnet whatever that setting says.
 *
 * The page has a switch between two handle registries; both choices use the same creator_pay.
 * Version 2 calls the handle registry in use, where `update` renames a handle. Version 1 calls the first
 * registry, where `update` points a handle at another wallet. `v` says which, and defaults to the registry in use.
 */
export function week1Config(v: Week1Version = 2): { on: true; version: Week1Version; handleRegistry: string; creatorPay: string } | { on: false; reason: string } {
  const e = env();
  if (!e.WEEK1_TEST_ENABLED) return { on: false, reason: "The Week 1 test page is switched off. Set WEEK1_TEST_ENABLED=true to use it." };
  if (!network().isTestnet) return { on: false, reason: "The Week 1 test page only runs on the test network." };
  const setting = v === 1 ? "SOROBAN_HANDLE_REGISTRY_V1_CONTRACT_ID" : "SOROBAN_HANDLE_REGISTRY_CONTRACT_ID";
  const handleRegistry = e[setting];
  if (!handleRegistry || !e.SOROBAN_CREATOR_PAY_CONTRACT_ID) {
    return { on: false, reason: `Set ${setting} and SOROBAN_CREATOR_PAY_CONTRACT_ID to use this Week 1 test page.` };
  }
  return { on: true, version: v, handleRegistry, creatorPay: e.SOROBAN_CREATOR_PAY_CONTRACT_ID };
}

/** The same, or a 404: when the page is off its routes should look like they do not exist. */
export function requireWeek1(v: Week1Version = 2) {
  const c = week1Config(v);
  if (!c.on) throw new HttpError(404, c.reason, "WEEK1_OFF");
  return c;
}

/** creator_pay is the same contract on both pages, so it is found without asking for either registry. */
function creatorPayId(): string {
  const e = env();
  if (!e.WEEK1_TEST_ENABLED || !network().isTestnet || !e.SOROBAN_CREATOR_PAY_CONTRACT_ID) throw new HttpError(404, "The Week 1 test page is switched off.", "WEEK1_OFF");
  return e.SOROBAN_CREATOR_PAY_CONTRACT_ID;
}

const HANDLE_ERRORS: Record<number, string> = {
  1: "That handle is not valid. Use 3 to 20 letters, numbers or underscores.",
  2: "That handle is already taken.",
  3: "That handle is reserved and cannot be claimed.",
  4: "This wallet already has a handle. One wallet holds one handle.",
  5: "That handle does not exist.",
  6: "That person already holds this handle.",
  7: "That handle was given up recently and is not free yet.",
  12: "That is already your handle.",
  13: "This handle was renamed less than 7 days ago. It can be renamed again 7 days after its last rename.",
};
/** The same list as seen by the two sides of a hand-over. */
const GIVE_ERRORS: Record<number, string> = { ...HANDLE_ERRORS, 4: "That person's wallet already holds a handle. One wallet holds one handle." };
const TAKE_ERRORS: Record<number, string> = { ...HANDLE_ERRORS, 4: "Your wallet already holds a handle. One wallet holds one handle.", 6: "You already hold this handle." };
const PAY_ERRORS: Record<number, string> = {
  1: "The shares are not valid. Use 1 to 5 different people with shares that add up to 100%.",
  2: "The price is too small to share that way.",
  3: "That currency is not allowed for paid posts.",
  4: "That post is already listed.",
  5: "That post does not exist.",
  6: "That post is not for sale.",
  7: "You already have access to this post, or you are one of the people it pays.",
};

/** Turns the network's raw refusal into plain words, using the contract's own error list. */
const explain = (errors: Record<number, string>) => (raw: string) => {
  const m = raw.match(/Error\(Contract, #(\d+)\)/);
  if (m && errors[Number(m[1])]) return errors[Number(m[1])];
  if (/trustline/i.test(raw)) return "One of the wallets cannot receive USDC yet. Use XLM, or add USDC to that wallet first.";
  if (/balance|insufficient|underfunded/i.test(raw)) return "Not enough balance for this, including the network fee.";
  return "The network refused this during the dry run. Nothing was sent.";
};

const str = (s: string) => nativeToScVal(s, { type: "string" });
const bytes32 = (hex: string) => xdr.ScVal.scvBytes(Buffer.from(hex, "hex"));
const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
/** A Split struct. Soroban wants a struct's fields as a map with the names in alphabetical order. */
const split = (to: string, bps: number) =>
  xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("bps"), val: nativeToScVal(bps, { type: "u32" }) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("to"), val: scAddress(to) }),
  ]);
const isHex32 = (s: string) => /^[0-9a-f]{64}$/.test(s);

async function read<T>(contractId: string, method: string, args: xdr.ScVal[]): Promise<T | null> {
  const v = await simulateRead(contractId, method, args);
  if (!v) return null;
  return (scValToNative(v) as T | null | undefined) ?? null;
}

/** Usernames for a set of wallet addresses, for showing people instead of long addresses. */
async function usernamesOf(addresses: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unique = [...new Set(addresses)].filter((a) => /^G[A-Z2-7]{55}$/.test(a));
  if (!unique.length) return out;
  const { data } = await db().from("linked_wallets").select("address, profiles!inner(username)").in("address", unique).eq("network", env().STELLAR_NETWORK);
  for (const row of (data ?? []) as unknown as { address: string; profiles: { username: string } | { username: string }[] }[]) {
    const p = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
    if (p?.username) out.set(row.address, p.username);
  }
  return out;
}

// ───────────────────────────── handle_registry ─────────────────────────────

export function buildClaimTx(owner: string, handle: string, v: Week1Version = 2) {
  return buildContractCallTx(owner, requireWeek1(v).handleRegistry, "claim", [scAddress(owner), str(handle)], explain(HANDLE_ERRORS));
}

/** The handle a wallet holds on the registry, or null. */
export function handleOf(wallet: string, v: Week1Version = 2): Promise<string | null> {
  return read<string>(requireWeek1(v).handleRegistry, "handle_of", [scAddress(wallet)]);
}

/** 7 days, in seconds: how long after a rename the registry allows the next one. */
const RENAME_WAIT_SECS = 7 * 24 * 60 * 60;

/**
 * What the registry says about a handle: free, reserved, or who holds it.
 * On the registry in use a handle always pays its holder. On the first registry it can point somewhere else.
 */
export async function lookupHandle(handle: string, v: Week1Version = 2): Promise<Week1Handle> {
  const id = requireWeek1(v).handleRegistry;
  const [record, reserved] = await Promise.all([
    read<{ owner: string; target?: string; renamed_at?: bigint | number | null }>(id, "get", [str(handle)]),
    read<boolean>(id, "is_reserved", [str(handle)]),
  ]);
  const available = !record && !reserved ? (await read<boolean>(id, "is_available", [str(handle)])) === true : false;
  const owner = record ? String(record.owner) : null;
  const base = { handle, available, reserved: reserved === true, owner };
  if (v === 1) {
    const target = record?.target ? String(record.target) : null;
    const names = owner && target ? await usernamesOf([owner, target]) : new Map<string, string>();
    return { ...base, ownerUsername: owner ? names.get(owner) ?? null : null, target, targetUsername: target ? names.get(target) ?? null : null };
  }
  const names = owner ? await usernamesOf([owner]) : new Map<string, string>();
  const renamed = record?.renamed_at == null ? null : Number(record.renamed_at);
  return { ...base, ownerUsername: owner ? names.get(owner) ?? null : null, renameAt: renamed === null ? null : new Date((renamed + RENAME_WAIT_SECS) * 1000).toISOString() };
}

/**
 * The owner renames their handle (the registry's `update`). The new name must be free, as for a claim.
 * The name they leave is locked for 30 days, and the handle cannot be renamed again for 7 days.
 */
export function buildUpdateTx(owner: string, handle: string, newHandle: string) {
  return buildContractCallTx(owner, requireWeek1(2).handleRegistry, "update", [str(handle), str(newHandle)], explain(HANDLE_ERRORS));
}

/** The first registry's `update`: the owner points their handle at another wallet. They still own it. */
export function buildRepointTx(owner: string, handle: string, target: string) {
  return buildContractCallTx(owner, requireWeek1(1).handleRegistry, "update", [str(handle), scAddress(target)], explain(HANDLE_ERRORS));
}

/** The owner gives the handle up. The contract keeps the name out of everyone's reach for 30 days. */
export function buildReleaseTx(owner: string, handle: string, v: Week1Version = 2) {
  return buildContractCallTx(owner, requireWeek1(v).handleRegistry, "release", [str(handle)], explain(HANDLE_ERRORS));
}

// ── Handing a handle to someone else ──
// The contract wants both people to agree. Senda signs one transaction per person, so it is done in two steps:
//   1. the owner signs an approval of exactly "give @handle to this wallet", good for about an hour.
//      It is returned as a transfer code. Nothing is stored and nothing has changed on Stellar yet.
//   2. the receiver pastes the code and signs the transaction that carries the owner's approval.
// The code is only of use to the receiver it names: the contract also needs that account's own signature.

/** About an hour of ledgers: how long a transfer code can be used. */
export const TRANSFER_VALID_LEDGERS = 720;

const transferArgs = (handle: string, newOwner: string) => [str(handle), scAddress(newOwner)];

async function activeAccount(address: string, whose: string) {
  try {
    return await sorobanRpc().getAccount(address);
  } catch {
    throw new TxBuildError(`${whose} wallet is not active on the test network yet.`, "ACCOUNT_NOT_FOUND");
  }
}

function handOverTx(account: Awaited<ReturnType<typeof activeAccount>>, op: ReturnType<typeof Operation.invokeContractFunction>): Transaction {
  return new TransactionBuilder(account, { fee: "100000", networkPassphrase: network().passphrase }).setTimeout(TX_TIMEOUT_SECONDS).addOperation(op).build();
}

type HandOver = { entry: xdr.SorobanAuthorizationEntry; handle: string; from: string; to: string; validUntilLedger: number; signed: boolean };

/** Reads an approval or a transfer code and accepts only one thing: handle_registry.transfer(handle, wallet) on this registry. */
function readHandOver(text: string, what: "approval" | "code", v: Week1Version): HandOver {
  const refuse = () => bad(what === "code" ? "That is not a transfer code. Paste the whole code." : "That approval could not be read. Start again.");
  const entry = parseApproval(text);
  if (!entry) throw refuse();
  try {
    const call = readApproval(entry);
    // A code made on one test page names that page's registry, so it is not a code on the other.
    if (call.contract !== requireWeek1(v).handleRegistry || call.method !== "transfer" || call.args.length !== 2) throw refuse();
    const handle: unknown = scValToNative(call.args[0]);
    const to: unknown = scValToNative(call.args[1]);
    if (typeof handle !== "string" || handle !== tidyHandle(handle) || handleProblem(handle)) throw refuse();
    if (typeof to !== "string" || !/^G[A-Z2-7]{55}$/.test(to) || to === call.signer) throw refuse();
    return { entry, handle, from: call.signer, to, validUntilLedger: call.validUntilLedger, signed: call.signed };
  } catch (e) {
    if (e instanceof HttpError && e.code === "WEEK1_OFF") throw e;
    throw refuse();
  }
}

/** Step 1, before signing: the approval the owner is asked to sign, and the 32 bytes their wallet signs. */
export async function prepareHandOver(owner: string, handle: string, newOwner: string, v: Week1Version = 2): Promise<{ entry: string; hash: string; validUntilLedger: number }> {
  const id = requireWeek1(v).handleRegistry;
  // A dry run of the hand-over as the receiver will send it. The network answers with what the owner must approve,
  // and refuses here if the hand-over could not work (the receiver already holds a handle, say).
  const account = await activeAccount(newOwner, "That person's");
  const sim = await sorobanRpc().simulateTransaction(handOverTx(account, new Contract(id).call("transfer", ...transferArgs(handle, newOwner))));
  if (rpc.Api.isSimulationError(sim)) throw new TxBuildError(explain(GIVE_ERRORS)(sim.error), "SIMULATION_FAILED");
  const wanted = (sim.result?.auth ?? []).find((e) => { try { return readApproval(e).signer === owner; } catch { return false; } });
  if (!wanted) throw new TxBuildError("Only the wallet that holds this handle can give it away.", "NOT_OWNER");
  const validUntilLedger = sim.latestLedger + TRANSFER_VALID_LEDGERS;
  const entry = withExpiry(wanted, validUntilLedger);
  return { entry: entry.toXDR("base64"), hash: approvalHash(entry, network().passphrase).toString("hex"), validUntilLedger };
}

/** Step 1, after signing: checks the owner's signature and returns the transfer code. Nothing is sent to Stellar. */
export async function finishHandOver(owner: string, approval: string, signatureHex: string, v: Week1Version = 2): Promise<{ code: string; handle: string; to: string }> {
  const t = readHandOver(approval, "approval", v);
  if (t.signed) throw bad("That approval could not be read. Start again.");
  if (t.from !== owner) throw bad("That approval is for a different wallet.");
  const [latest, held] = await Promise.all([sorobanRpc().getLatestLedger(), handleOf(owner, v)]);
  if (held !== t.handle) throw bad("Your wallet does not hold that handle.");
  if (t.validUntilLedger <= latest.sequence || t.validUntilLedger > latest.sequence + TRANSFER_VALID_LEDGERS + 60) throw bad("That approval ran out of time. Start again.");
  try {
    const signed = await signApproval(t.entry, signatureHex, network().passphrase);
    return { code: signed.toXDR("base64"), handle: t.handle, to: t.to };
  } catch {
    throw bad("Your wallet's signature did not match. Nothing was approved. Try again.");
  }
}

/** What a transfer code says, without using it. */
export function readTransferCode(code: string, v: Week1Version = 2): { handle: string; from: string; to: string; validUntilLedger: number } {
  const t = readHandOver(code, "code", v);
  return { handle: t.handle, from: t.from, to: t.to, validUntilLedger: t.validUntilLedger };
}

const explainTake = (raw: string) =>
  /Error\(Auth,/.test(raw) ? "That transfer code was already used or is no longer valid. Ask for a new one." : explain(TAKE_ERRORS)(raw);

/** Step 2: the receiver's transaction, carrying the owner's signed approval. The receiver signs it like any other. */
export async function buildTakeHandleTx(newOwner: string, code: string, v: Week1Version = 2): Promise<{ tx: Transaction; handle: string; from: string }> {
  const id = requireWeek1(v).handleRegistry;
  const t = readHandOver(code, "code", v);
  if (!t.signed || !approvalIsSigned(t.entry, network().passphrase)) throw bad("That transfer code is not complete. Ask for a new one.");
  if (t.to !== newOwner) throw bad("This code was made for a different account. Sign in as the person it was made for.");
  const [latest, record] = await Promise.all([sorobanRpc().getLatestLedger(), read<{ owner: string }>(id, "get", [str(t.handle)])]);
  if (t.validUntilLedger <= latest.sequence) throw bad("That transfer code has run out of time. Ask for a new one.");
  if (!record || String(record.owner) !== t.from) throw bad("That transfer code can no longer be used. The handle is not held by the person who made it.");
  const account = await activeAccount(newOwner, "Your");
  // Both approvals travel with the call: the owner's signed one, and the receiver's, which is their signature on this transaction.
  const tx = handOverTx(account, Operation.invokeContractFunction({ contract: id, function: "transfer", args: transferArgs(t.handle, newOwner), auth: [t.entry, senderApproval(t.entry)] }));
  const sim = await sorobanRpc().simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new TxBuildError(explainTake(sim.error), "SIMULATION_FAILED");
  return { tx: rpc.assembleTransaction(tx, sim).build(), handle: t.handle, from: t.from };
}

/** Usernames for wallet addresses, for the page. */
export const namesOf = (addresses: string[]) => usernamesOf(addresses);

// ─────────────────────────────── creator_pay ───────────────────────────────

const assetOf = (tokenContract: string): AssetCode | null => (["XLM", "USDC"] as const).find((c) => { try { return assetContractId(c) === tokenContract; } catch { return false; } }) ?? null;

/** A fresh post: its random salt, and the id the contract will give it, sha256(creator address as XDR + salt). */
export function newPost(creator: string) {
  const salt = randomBytes(32);
  const id = createHash("sha256").update(scAddress(creator).toXDR()).update(salt).digest("hex");
  return { salt: salt.toString("hex"), id };
}

export function buildListTx(a: { creator: string; salt: string; asset: AssetCode; price: bigint; splits: { to: string; bps: number }[] }) {
  return buildContractCallTx(a.creator, creatorPayId(), "list_post", [
    scAddress(a.creator), bytes32(a.salt), scAddress(assetContractId(a.asset)), i128(a.price), xdr.ScVal.scvVec(a.splits.map((s) => split(s.to, s.bps))),
  ], explain(PAY_ERRORS));
}

export function buildPurchaseTx(buyer: string, postId: string) {
  return buildContractCallTx(buyer, creatorPayId(), "purchase", [scAddress(buyer), bytes32(postId)], explain(PAY_ERRORS));
}

type RawPost = { creator: string; token: string; price: bigint; splits: { to: string; bps: number }[]; active: boolean; sold: number };

/** A post as the contract holds it, with each person's part worked out, or null if there is no such post. */
export async function readPost(postId: string, viewer: string | null): Promise<Week1Post | null> {
  if (!isHex32(postId)) return null;
  const id = creatorPayId();
  const raw = await read<RawPost>(id, "get_post", [bytes32(postId)]);
  if (!raw) return null;
  const splits = raw.splits.map((s) => ({ to: String(s.to), bps: Number(s.bps) }));
  const creator = String(raw.creator);
  const price = BigInt(raw.price);
  const parts = partsOf(price, splits.map((s) => s.bps));
  const [names, access] = await Promise.all([
    usernamesOf([creator, ...splits.map((s) => s.to)]),
    viewer ? read<boolean>(id, "has_access", [bytes32(postId), scAddress(viewer)]) : Promise.resolve(false),
  ]);
  return {
    id: postId,
    creator, creatorUsername: names.get(creator) ?? null,
    asset: assetOf(String(raw.token)) ?? "token", price: fromStroops(price),
    active: raw.active === true, sold: Number(raw.sold),
    shares: splits.map((s, i) => ({ address: s.to, username: names.get(s.to) ?? null, percent: ((s.bps * 100) / BPS_TOTAL).toString(), amount: fromStroops(parts[i]) })),
    access: access === true,
    mine: !!viewer && (viewer === creator || splits.some((s) => s.to === viewer)),
  };
}
