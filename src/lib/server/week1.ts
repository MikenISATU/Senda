import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { fromStroops } from "@/lib/stellar/amount";
import { assetContractId, network, type AssetCode } from "@/lib/stellar/network";
import { buildContractCallTx, scAddress, simulateRead } from "@/lib/stellar/tx";
import { BPS_TOTAL, partsOf, type Week1Handle, type Week1Post } from "@/lib/week1";
import { env } from "./env";
import { HttpError } from "./http";
import { db } from "./supabase";

/**
 * The Week 1 test page: real calls to the handle_registry and creator_pay contracts on testnet,
 * signed by the person's own wallet through the same prepare, review, sign, submit steps as every payment.
 *
 * It is off unless WEEK1_TEST_ENABLED=true, and it never runs on mainnet whatever that setting says.
 */
export function week1Config(): { on: true; handleRegistry: string; creatorPay: string } | { on: false; reason: string } {
  const e = env();
  if (!e.WEEK1_TEST_ENABLED) return { on: false, reason: "The Week 1 test page is switched off. Set WEEK1_TEST_ENABLED=true to use it." };
  if (!network().isTestnet) return { on: false, reason: "The Week 1 test page only runs on the test network." };
  if (!e.SOROBAN_HANDLE_REGISTRY_CONTRACT_ID || !e.SOROBAN_CREATOR_PAY_CONTRACT_ID) {
    return { on: false, reason: "Set SOROBAN_HANDLE_REGISTRY_CONTRACT_ID and SOROBAN_CREATOR_PAY_CONTRACT_ID to use the Week 1 test page." };
  }
  return { on: true, handleRegistry: e.SOROBAN_HANDLE_REGISTRY_CONTRACT_ID, creatorPay: e.SOROBAN_CREATOR_PAY_CONTRACT_ID };
}

/** The same, or a 404: when the page is off its routes should look like they do not exist. */
export function requireWeek1() {
  const c = week1Config();
  if (!c.on) throw new HttpError(404, c.reason, "WEEK1_OFF");
  return c;
}

const HANDLE_ERRORS: Record<number, string> = {
  1: "That handle is not valid. Use 3 to 20 letters, numbers or underscores.",
  2: "That handle is already taken.",
  3: "That handle is reserved and cannot be claimed.",
  4: "This wallet already has a handle. One wallet holds one handle.",
  5: "That handle does not exist.",
  7: "That handle was given up recently and is not free yet.",
};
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

export function buildClaimTx(owner: string, handle: string) {
  return buildContractCallTx(owner, requireWeek1().handleRegistry, "claim", [scAddress(owner), str(handle)], explain(HANDLE_ERRORS));
}

/** The handle a wallet holds on the registry, or null. */
export function handleOf(wallet: string): Promise<string | null> {
  return read<string>(requireWeek1().handleRegistry, "handle_of", [scAddress(wallet)]);
}

/** What the registry says about a handle: free, reserved, or who holds it and where it points. */
export async function lookupHandle(handle: string): Promise<Week1Handle> {
  const id = requireWeek1().handleRegistry;
  const [record, reserved] = await Promise.all([
    read<{ owner: string; target: string }>(id, "get", [str(handle)]),
    read<boolean>(id, "is_reserved", [str(handle)]),
  ]);
  const available = !record && !reserved ? (await read<boolean>(id, "is_available", [str(handle)])) === true : false;
  const owner = record ? String(record.owner) : null;
  const names = owner ? await usernamesOf([owner]) : new Map<string, string>();
  return { handle, available, reserved: reserved === true, owner, target: record ? String(record.target) : null, ownerUsername: owner ? names.get(owner) ?? null : null };
}

// ─────────────────────────────── creator_pay ───────────────────────────────

const assetOf = (tokenContract: string): AssetCode | null => (["XLM", "USDC"] as const).find((c) => { try { return assetContractId(c) === tokenContract; } catch { return false; } }) ?? null;

/** A fresh post: its random salt, and the id the contract will give it, sha256(creator address as XDR + salt). */
export function newPost(creator: string) {
  const salt = randomBytes(32);
  const id = createHash("sha256").update(scAddress(creator).toXDR()).update(salt).digest("hex");
  return { salt: salt.toString("hex"), id };
}

export function buildListTx(a: { creator: string; salt: string; asset: AssetCode; price: bigint; splits: { to: string; bps: number }[] }) {
  return buildContractCallTx(a.creator, requireWeek1().creatorPay, "list_post", [
    scAddress(a.creator), bytes32(a.salt), scAddress(assetContractId(a.asset)), i128(a.price), xdr.ScVal.scvVec(a.splits.map((s) => split(s.to, s.bps))),
  ], explain(PAY_ERRORS));
}

export function buildPurchaseTx(buyer: string, postId: string) {
  return buildContractCallTx(buyer, requireWeek1().creatorPay, "purchase", [scAddress(buyer), bytes32(postId)], explain(PAY_ERRORS));
}

type RawPost = { creator: string; token: string; price: bigint; splits: { to: string; bps: number }[]; active: boolean; sold: number };

/** A post as the contract holds it, with each person's part worked out, or null if there is no such post. */
export async function readPost(postId: string, viewer: string | null): Promise<Week1Post | null> {
  if (!isHex32(postId)) return null;
  const id = requireWeek1().creatorPay;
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
