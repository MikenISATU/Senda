import "server-only";
import { Address, Transaction, TransactionBuilder, scValToNative, type xdr } from "@stellar/stellar-sdk";
import { fromStroops } from "@/lib/stellar/amount";
import { assetContractId, network, type AssetCode } from "@/lib/stellar/network";
import { pollSoroban, scAddress, simulateRead, submitSoroban, type SubmitResult } from "@/lib/stellar/tx";
import { ConfigError, env } from "./env";
import { HttpError } from "./http";
import { db, must } from "./supabase";

/**
 * Trustless Work (trustlesswork.com) is escrow-as-a-service on Stellar. Senda
 * uses its multi-release escrow for milestone jobs: each milestone has its own
 * amount and is approved and paid on its own.
 *
 * How it fits Senda's signing rule (the server never signs for a user):
 *   1. this file asks the Trustless Work API to BUILD an unsigned transaction
 *   2. assertSafeEscrowTx() checks that transaction does only what we asked
 *   3. the user's wallet signs it through the normal Senda review screen
 *   4. the signed transaction is submitted and confirmed on Stellar
 *
 * The API key is a server secret. It never reaches the browser or the logs.
 */

export type TwConfig = { baseUrl: string; apiKey: string; platform: string; resolver: string; admin: string };

const G = /^G[A-Z2-7]{55}$/;

function readConfig(): { cfg: TwConfig | null; missing: string[] } {
  const e = env();
  const baseUrl = (e.TRUSTLESS_WORK_API_URL || (network().isTestnet ? "https://beta.api.trustlesswork.com" : "")).replace(/\/+$/, "");
  const platform = e.TRUSTLESS_WORK_PLATFORM_ADDRESS || e.TREASURY_PUBLIC_ADDRESS || "";
  const resolver = e.TRUSTLESS_WORK_DISPUTE_RESOLVER_ADDRESS || "";
  const admin = e.TRUSTLESS_WORK_ADMIN_ADDRESS || "";
  const missing: string[] = [];
  if (!e.TRUSTLESS_WORK_API_KEY) missing.push("TRUSTLESS_WORK_API_KEY");
  if (!baseUrl.startsWith("https://")) missing.push("TRUSTLESS_WORK_API_URL");
  if (!G.test(platform)) missing.push("TRUSTLESS_WORK_PLATFORM_ADDRESS (or TREASURY_PUBLIC_ADDRESS)");
  if (!G.test(resolver)) missing.push("TRUSTLESS_WORK_DISPUTE_RESOLVER_ADDRESS");
  if (!G.test(admin)) missing.push("TRUSTLESS_WORK_ADMIN_ADDRESS");
  // Trustless Work requires the admin and the dispute resolver to hold no other role.
  if (!missing.length && new Set([platform, resolver, admin]).size !== 3) missing.push("TRUSTLESS_WORK platform, dispute resolver and admin must be three different addresses");
  return { cfg: missing.length ? null : { baseUrl, apiKey: e.TRUSTLESS_WORK_API_KEY!, platform, resolver, admin }, missing };
}

/** Null when milestone jobs are not set up. Never throws for a missing setting. */
export function twConfig(): TwConfig | null {
  return readConfig().cfg;
}

export function requireTw(): TwConfig {
  const { cfg, missing } = readConfig();
  if (!cfg) throw new ConfigError(missing);
  return cfg;
}

// ─────────────────────────────── API client ───────────────────────────────

export class TwError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

async function twFetch<T>(cfg: TwConfig, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "x-api-key": cfg.apiKey, Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(25_000),
      cache: "no-store",
    });
  } catch {
    throw new TwError(0, "NETWORK", "No answer from the escrow service.");
  }
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) throw new TwError(res.status, String(json?.code ?? "HTTP"), String(json?.detail ?? json?.message ?? json?.title ?? `HTTP ${res.status}`).slice(0, 300));
  return (json ?? {}) as T;
}

/** Turns an escrow API failure into a plain message for the person. */
export function twHttpError(e: unknown): never {
  if (!(e instanceof TwError)) throw e;
  if (e.status === 0 || e.status >= 500 || e.status === 408 || e.status === 429) {
    throw new HttpError(502, "The escrow service (Trustless Work) is not answering right now. Nothing was sent. Try again in a minute.", "ESCROW_UNAVAILABLE");
  }
  if (e.status === 401) {
    console.error("[trustless] API key rejected");
    throw new HttpError(503, "Milestone payments are not set up correctly on the server yet.", "NOT_CONFIGURED");
  }
  throw new HttpError(422, `The escrow did not accept this: ${e.message}`, "ESCROW_REJECTED");
}

type Built = { unsignedXdr: string; txHash: string; contractId?: string | null };
const V2 = "/escrow/multi-release/v2";

export type MilestoneTerm = { description: string; amount: string };

/**
 * Trustless Work takes its platform fee as a whole percent (1 = 1%) and refuses
 * anything else. Senda's fee is set in hundredths of a percent, so it is rounded
 * DOWN here: a 2.5% fee becomes 2% on milestone jobs, never more than Senda says it charges.
 */
export function escrowFeePercent(platformBps: number): number {
  if (!Number.isFinite(platformBps) || platformBps <= 0) return 0;
  return Math.min(99, Math.floor(platformBps / 100));
}

export function buildDeploy(a: { jobId: string; title: string; description: string; client: string; freelancer: string; milestones: MilestoneTerm[]; platformFeePercent: number; asset?: "XLM" | "USDC" }) {
  const cfg = requireTw();
  return twFetch<Built>(cfg, `${V2}/deploy`, {
    signer: a.client,
    engagementId: `senda-${a.jobId}`,
    title: a.title.slice(0, 100),
    description: a.description.replace(/\s+/g, " ").slice(0, 300),
    roles: {
      approvers: [a.client],
      serviceProviders: [a.freelancer],
      platform: cfg.platform,
      releaseSigners: [a.client],
      disputeResolvers: [cfg.resolver],
      admin: cfg.admin,
    },
    // Whole percent only (see escrowFeePercent). Rounded down again here so no caller can send a fraction.
    platformFee: Math.max(0, Math.floor(a.platformFeePercent)),
    milestones: a.milestones.map((m) => ({ description: m.description, amount: Number(m.amount), receiver: a.freelancer, status: "pending", approvalsTarget: 1 })),
    trustline: { contractId: assetContractId(a.asset ?? "USDC") },
  }).catch(twHttpError);
}

export const buildFund = (a: { contractId: string; signer: string; amount: string }) =>
  twFetch<Built>(requireTw(), `${V2}/fund`, { contractId: a.contractId, signer: a.signer, amount: Number(a.amount) }).catch(twHttpError);

export const buildDeliver = (a: { contractId: string; freelancer: string; index: number; evidence: string }) =>
  twFetch<Built>(requireTw(), `${V2}/change-milestone-status`, { contractId: a.contractId, serviceProvider: a.freelancer, updates: [{ index: a.index, newStatus: "completed", newEvidence: a.evidence }] }).catch(twHttpError);

export const buildRelease = (a: { contractId: string; client: string; index: number }) =>
  twFetch<Built>(requireTw(), `${V2}/approve-and-release-milestones`, { contractId: a.contractId, signer: a.client, milestoneIndexes: [a.index] }).catch(twHttpError);

export const buildDispute = (a: { contractId: string; signer: string; index: number; reason: string }) =>
  twFetch<Built>(requireTw(), `${V2}/dispute-milestones`, { contractId: a.contractId, signer: a.signer, milestoneIndexes: [a.index], reason: a.reason }).catch(twHttpError);

export const buildResolve = (a: { contractId: string; resolver: string; index: number; split: { address: string; amount: string }[] }) =>
  twFetch<Built>(requireTw(), `${V2}/resolve-dispute`, {
    contractId: a.contractId, disputeResolver: a.resolver, milestoneIndexes: [a.index],
    distributions: a.split.filter((s) => Number(s.amount) > 0).map((s) => ({ address: s.address, amount: Number(s.amount) })),
  }).catch(twHttpError);

/** Deep check for /api/health: is the service reachable and is the key accepted? */
export async function twHealth() {
  const cfg = requireTw();
  try {
    await twFetch(cfg, `${V2}/${assetContractId("USDC")}`);
  } catch (e) {
    const t = e as TwError;
    if (!(t instanceof TwError) || t.status === 0) throw new Error("Trustless Work is not reachable.");
    if (t.status === 401) throw new Error("Trustless Work rejected the API key.");
    // Any other answer (this address is not an escrow) proves the service and the key work.
  }
}

// ─────────────────────── checking what we ask people to sign ───────────────────────

/** Deploying an escrow costs more than a normal call, but never anywhere near this. */
const MAX_FEE_STROOPS = 100_000_000n; // 10 XLM
const TOKEN_MOVERS = new Set(["transfer", "transfer_from", "approve", "burn", "burn_from", "clawback", "mint", "set_admin", "set_authorized"]);

const unsafe = (why: string) => new HttpError(502, `The escrow service returned a transaction Senda will not ask you to sign (${why}). Nothing was sent.`, "ESCROW_UNSAFE_TX");

export function parseEscrowTx(unsignedXdr: string): Transaction {
  let tx: ReturnType<typeof TransactionBuilder.fromXDR>;
  try {
    tx = TransactionBuilder.fromXDR(unsignedXdr, network().passphrase);
  } catch {
    throw unsafe("it could not be read");
  }
  if (!(tx instanceof Transaction)) throw unsafe("unexpected fee-bump envelope");
  return tx;
}

function walk(inv: xdr.SorobanAuthorizedInvocation, visit: (f: xdr.SorobanAuthorizedFunction) => void) {
  visit(inv.function);
  for (const sub of inv.subInvocations) walk(sub, visit);
}

export type EscrowStep = "deploy" | "fund" | "action";

/**
 * A third party built this transaction, so before a person signs it we check:
 *  - it comes from their wallet, is one contract call, and has a sane fee
 *  - after deploy, the call targets this job's escrow contract and nothing else
 *  - their signature authorizes no token movement at all, except when funding,
 *    where it must be exactly one transfer of the agreed amount, in the job's own
 *    currency (USDC unless told otherwise), from their wallet into this job's escrow
 * Anything else is refused and never shown for signing.
 */
export function assertSafeEscrowTx(tx: Transaction, o: { wallet: string; step: EscrowStep; contractId?: string | null; fundStroops?: bigint; asset?: "XLM" | "USDC" }) {
  if (tx.source !== o.wallet) throw unsafe("wrong source wallet");
  if (BigInt(tx.fee) > MAX_FEE_STROOPS) throw unsafe("network fee too high");
  if (tx.operations.length !== 1) throw unsafe("more than one operation");
  const op = tx.operations[0];
  if (op.type !== "invokeHostFunction") throw unsafe("not a contract call");
  if (op.source && op.source !== o.wallet) throw unsafe("wrong operation source");

  const fn = op.func;
  if (o.step === "deploy") {
    if (fn.type === "hostFunctionTypeUploadContractWasm") throw unsafe("unexpected deploy call");
  } else {
    if (!o.contractId) throw unsafe("escrow contract unknown");
    if (fn.type !== "hostFunctionTypeInvokeContract") throw unsafe("not a contract call");
    const target = Address.fromScAddress(fn.invokeContract.contractAddress).toString();
    if (target !== o.contractId) throw unsafe("call targets a different contract");
  }

  const jobToken = assetContractId(o.asset ?? "USDC");
  const tokens = new Set([assetContractId("USDC"), assetContractId("XLM")]);
  let funded = 0;
  for (const entry of op.auth ?? []) {
    walk(entry.rootInvocation, (f) => {
      if (f.type !== "sorobanAuthorizedFunctionTypeContractFn") return;
      const call = f.contractFn;
      const target = Address.fromScAddress(call.contractAddress).toString();
      const name = call.functionName.toString();
      if (!tokens.has(target) && !TOKEN_MOVERS.has(name)) return;
      // From here on this is a token call made with the person's authority.
      if (o.step !== "fund" || target !== jobToken || name !== "transfer") throw unsafe("unexpected token movement");
      const [from, to, amount] = call.args.map((v) => scValToNative(v) as unknown);
      if (from !== o.wallet) throw unsafe("transfer is not from your wallet");
      if (to !== o.contractId) throw unsafe("transfer does not go into this job's escrow");
      if (typeof amount !== "bigint" || amount !== o.fundStroops) throw unsafe("transfer amount differs from the agreed total");
      funded++;
    });
  }
  if (o.step === "fund" && funded !== 1) throw unsafe("funding transfer missing");
}

/**
 * Submits a signed escrow transaction the way Trustless Work documents it
 * (through its send-transaction endpoint), then confirms the result on Stellar
 * itself. If the service is down, the same signed transaction goes straight to
 * the network instead: it is valid either way and can only ever apply once.
 */
export async function submitTrustless(tx: Transaction): Promise<SubmitResult> {
  const hash = Buffer.from(tx.hash()).toString("hex");
  const cfg = twConfig();
  let rejected: string | null = null;
  let sent = false;
  if (cfg) {
    try {
      await twFetch(cfg, "/stellar/send-transaction", { signedXdr: tx.toXDR() });
      sent = true;
    } catch (e) {
      const t = e as TwError;
      if (t instanceof TwError && t.status >= 400 && t.status < 500 && t.status !== 408 && t.status !== 429) rejected = t.message;
    }
  }
  const first = await pollSoroban(hash, sent ? 20_000 : 3_000);
  if (first.status !== "pending") return first;
  if (rejected) return { status: "failed", hash, error: rejected.slice(0, 200) };
  if (sent) return first;
  const direct = await submitSoroban(tx).catch(() => ({ status: "pending", hash }) as SubmitResult);
  if (direct.status !== "failed") return direct;
  // "Rejected" can also mean it had already landed a moment earlier. The chain decides.
  const last = await pollSoroban(hash, 3_000);
  return last.status === "pending" ? direct : last;
}

// ─────────────────────────────── escrow state ───────────────────────────────

export type MilestoneState = {
  index: number; description: string; amount: string; status: string; evidence: string;
  approved: boolean; released: boolean; disputed: boolean; resolved: boolean; disputeReason: string;
};
export type EscrowState = { balance: string; platformFee: number; milestones: MilestoneState[]; mismatch: string | null };

export type TwEscrowRow = {
  job_id: string; contract_id: string | null; client_address: string; freelancer_address: string; amount: string;
  deploy_tx: string | null; fund_tx: string | null; last_tx: string | null; state: EscrowState | null; last_synced_at: string | null;
};

type RawMilestone = {
  description?: string; amount?: number | string; status?: string; evidence?: string; released?: boolean; receiver?: string;
  approvals?: { target?: number; approvalCount?: number };
  dispute?: { isDisputed?: boolean; resolved?: boolean; reason?: string };
};
type RawEscrow = { balance?: number | string; platformFee?: number; roles?: { approvers?: string[]; serviceProviders?: string[]; releaseSigners?: string[] }; milestones?: RawMilestone[] };

/** Reads the escrow from Trustless Work (which reads the contract) and checks it against the agreed terms. */
export async function readEscrow(row: Pick<TwEscrowRow, "contract_id" | "client_address" | "freelancer_address">, terms: MilestoneTerm[]): Promise<EscrowState | null> {
  if (!row.contract_id) return null;
  const raw = await twFetch<RawEscrow>(requireTw(), `${V2}/${row.contract_id}`);
  const list = raw.milestones ?? [];
  // Compare what the escrow says with what was agreed. A field the service does not return is not treated as a difference.
  const lacks = (who: string[] | undefined, addr: string) => Array.isArray(who) && !who.includes(addr);
  let mismatch: string | null = null;
  if (lacks(raw.roles?.approvers, row.client_address) || lacks(raw.roles?.releaseSigners, row.client_address)) mismatch = "The client is not the approver on this escrow.";
  else if (lacks(raw.roles?.serviceProviders, row.freelancer_address)) mismatch = "The freelancer on this escrow differs from the job.";
  else if (list.length !== terms.length) mismatch = "The milestones on this escrow differ from the job.";
  else if (list.some((m, i) => (m.receiver !== undefined && m.receiver !== row.freelancer_address) || (m.amount !== undefined && Math.abs(Number(m.amount) - Number(terms[i].amount)) > 1e-7))) mismatch = "The amounts or the payee on this escrow differ from the job.";
  return {
    balance: String(raw.balance ?? 0),
    platformFee: Number(raw.platformFee ?? 0),
    mismatch,
    milestones: list.map((m, i) => ({
      index: i,
      description: String(m.description ?? ""),
      amount: String(m.amount ?? 0),
      status: String(m.status ?? "pending"),
      evidence: String(m.evidence ?? ""),
      approved: Number(m.approvals?.approvalCount ?? 0) >= Math.max(1, Number(m.approvals?.target ?? 1)),
      released: !!m.released,
      resolved: !!m.dispute?.resolved,
      disputed: !!m.dispute?.isDisputed && !m.dispute?.resolved,
      disputeReason: String(m.dispute?.reason ?? ""),
    })),
  };
}

/** Job status for a funded milestone job, worked out from the escrow. */
export function jobStatusFor(state: EscrowState): "IN_PROGRESS" | "DISPUTED" | "PAID" | "RESOLVED" {
  const ms = state.milestones;
  if (ms.length && ms.every((m) => m.released || m.resolved)) return ms.some((m) => m.resolved) ? "RESOLVED" : "PAID";
  return ms.some((m) => m.disputed) ? "DISPUTED" : "IN_PROGRESS";
}

export async function loadTwEscrow(jobId: string): Promise<TwEscrowRow | null> {
  return must(await db().from("tw_escrows").select("*").eq("job_id", jobId).maybeSingle()) as TwEscrowRow | null;
}

export async function loadMilestones(jobId: string): Promise<(MilestoneTerm & { idx: number })[]> {
  const rows = (must(await db().from("job_milestones").select("idx, description, amount").eq("job_id", jobId).order("idx")) as { idx: number; description: string; amount: string | number }[]) ?? [];
  return rows.map((r) => ({ idx: r.idx, description: r.description, amount: String(r.amount) }));
}

/**
 * What an address (a wallet or a contract) holds of XLM or USDC right now,
 * read from the token's own contract on Stellar. Read-only; nothing is signed.
 */
export async function tokenBalance(code: AssetCode, address: string): Promise<bigint> {
  const v = await simulateRead(assetContractId(code), "balance", [scAddress(address)]);
  if (!v) throw new Error("The token contract returned no balance");
  const n = scValToNative(v) as unknown;
  if (typeof n !== "bigint" && typeof n !== "number") throw new Error("Unexpected balance value");
  return BigInt(n);
}

/**
 * The money a milestone escrow is holding, read from Stellar itself rather
 * than from the escrow service's own figure, so it is right the moment a lock
 * or a payout confirms, for XLM as well as USDC. Null when it can't be read.
 */
export async function heldInEscrow(jobId: string, contractId: string | null): Promise<string | null> {
  if (!contractId) return null;
  try {
    const { data } = await db().from("jobs").select("asset").eq("id", jobId).maybeSingle();
    const code = (data as { asset?: string } | null)?.asset;
    if (code !== "XLM" && code !== "USDC") return null;
    return fromStroops(await tokenBalance(code, contractId));
  } catch (e) {
    console.warn("[trustless] could not read the held amount from Stellar", jobId, (e as Error).message);
    return null;
  }
}

/** Pulls escrow state into the cache table and moves the job along. The escrow is the authority, never the database. */
export async function syncMilestoneJob(jobId: string): Promise<EscrowState | null> {
  const row = await loadTwEscrow(jobId);
  if (!row?.contract_id || !row.deploy_tx) return null;
  const held = await heldInEscrow(jobId, row.contract_id);
  let state: EscrowState | null;
  try {
    state = await readEscrow(row, await loadMilestones(jobId));
  } catch (e) {
    // The escrow service did not answer. Still keep the held amount current, since that comes from Stellar.
    if (held !== null && row.state) await db().from("tw_escrows").update({ state: { ...row.state, balance: held } }).eq("job_id", jobId);
    throw e;
  }
  if (!state) return null;
  if (held !== null) state.balance = held;
  await db().from("tw_escrows").update({ state, last_synced_at: new Date().toISOString() }).eq("job_id", jobId);
  if (state.mismatch) {
    console.error("[trustless] escrow does not match agreed terms", jobId, state.mismatch);
    return state;
  }
  if (row.fund_tx) {
    const next = jobStatusFor(state);
    await db().from("jobs").update({ status: next }).eq("id", jobId).in("status", ["AWAITING_FUNDING", "FUNDED", "IN_PROGRESS", "DISPUTED"]).neq("status", next);
  }
  return state;
}
