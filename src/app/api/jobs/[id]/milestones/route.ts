import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser, requireWallet, walletOf } from "@/lib/server/auth";
import { feeConfig } from "@/lib/server/fees";
import { bad, body, forbidden, HttpError, ok, rateLimit, route } from "@/lib/server/http";
import { createIntent } from "@/lib/server/intents";
import { loadJob, roleIn } from "@/lib/server/jobs";
import { db, must } from "@/lib/server/supabase";
import {
  assertSafeEscrowTx, buildDeliver, buildDeploy, buildDispute, buildFund, buildRelease, buildResolve,
  loadMilestones, loadTwEscrow, parseEscrowTx, requireTw, syncMilestoneJob, type EscrowStep, escrowFeePercent,
} from "@/lib/server/trustless";
import { getBalances } from "@/lib/stellar/account";
import { feeText, formatAmount, fromStroops, toStroops } from "@/lib/stellar/amount";
import { pollSoroban } from "@/lib/stellar/tx";
import { scValToNative, type xdr } from "@stellar/stellar-sdk";

const index = z.number().int().min(0).max(9);
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("deploy") }),
  z.object({ action: z.literal("fund") }),
  z.object({ action: z.literal("deliver"), index, evidence: z.string().trim().min(3, "Say what you delivered, or paste a link.").max(500) }),
  z.object({ action: z.literal("release"), index }),
  z.object({ action: z.literal("dispute"), index, reason: z.string().trim().min(5, "Say briefly what went wrong.").max(500) }),
  z.object({ action: z.literal("resolve"), index, freelancerAmount: z.string().trim().max(24) }),
]);

const short = (c: string) => `${c.slice(0, 6)}...${c.slice(-6)}`;

/** Database amounts can arrive as a number or a string. Either way, exact stroops. */
const amt = (v: unknown) => toStroops(Number(v).toFixed(7));

/**
 * Milestone jobs: every step is a transaction built by Trustless Work, checked
 * by Senda, and signed by the person's own wallet. This route only prepares
 * the step; the escrow contract enforces who may do what.
 *
 *   deploy   client      creates the escrow for this job (no money moves)
 *   fund     client      locks the full amount in the escrow
 *   deliver  freelancer  marks one milestone as delivered, with a note or link
 *   release  client      approves one milestone and pays it out
 *   dispute  either      freezes one milestone
 *   resolve  mediator    splits a disputed milestone between the two sides
 */
export const POST = route(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const c = await requireUser(req);
  const signer = requireWallet(c);
  await rateLimit(`milestone:${c.profile.id}`, 20, 60);
  const b = await body(req, Body);
  const cfg = requireTw();
  const job = await loadJob(id) as Awaited<ReturnType<typeof loadJob>> & { escrow_provider?: string };
  if (job.escrow_provider !== "trustless_work") throw bad("This job is paid once, not by milestone.");
  const role = roleIn(job, c);
  // The escrow contract only accepts a settlement signed by the dispute resolver wallet.
  const isResolver = signer === cfg.resolver;
  const terms = await loadMilestones(id);
  if (!terms.length) throw bad("This job has no milestones.");
  const total = terms.reduce((n, m) => n + amt(m.amount), 0n);
  if (!job.freelancer_id || !job.agreed_amount) throw bad("No accepted offer yet.");

  // One escrow step at a time per job: a second one could be built on stale state.
  const inFlight = must(await db().from("tx_intents").select("id").eq("kind", "milestone_escrow").eq("status", "submitted").contains("payload", { jobId: id }).limit(1)) as { id: string }[];
  if (inFlight.length) throw new HttpError(409, "The last step for this job is still being confirmed. Give it a moment, then try again.", "CONFLICT");

  // The job's own currency. Milestone jobs can be in USDC or XLM.
  const code: "XLM" | "USDC" = job.asset === "XLM" ? "XLM" : "USDC";
  const money = (stroops: bigint) => `${formatAmount(stroops, 7)} ${code}`;
  let step: EscrowStep = "action";
  let built: { unsignedXdr: string; txHash: string; contractId?: string | null };
  let title: string;
  let lines: { label: string; value: string; detail?: boolean }[] = [{ label: "Job", value: job.title }];
  const payload: Record<string, unknown> = { jobId: id, step: b.action };
  let escrow = await loadTwEscrow(id);

  if (b.action === "deploy") {
    if (role !== "client") throw forbidden("Only the client creates the escrow.");
    if (job.status !== "AWAITING_FUNDING") throw bad("This job is not waiting for funding.");
    if (escrow?.deploy_tx) throw bad("The escrow for this job already exists. Lock the payment next.");
    const freelancer = await walletOf(job.freelancer_id);
    if (!freelancer) throw bad("The freelancer has no wallet.");
    if (amt(job.agreed_amount) !== total) throw bad("The agreed amount no longer matches the milestones. Send a new offer.");
    if (code === "USDC" && (await getBalances(freelancer)).usdc === null) throw bad("The freelancer hasn't turned on USDC yet. Ask them to open their Senda wallet once, then try again.");
    const fees = await feeConfig().catch(() => null);
    // The escrow service only takes a whole percent, so Senda's fee is rounded down for milestone jobs.
    const feePercent = fees && !fees.paused ? escrowFeePercent(fees.platformBps) : 0;
    must(await db().from("tw_escrows").upsert({ job_id: id, client_address: signer, freelancer_address: freelancer, amount: fromStroops(total) }, { onConflict: "job_id" }));
    built = await buildDeploy({ jobId: id, title: job.title, description: job.description, client: signer, freelancer, milestones: terms.map((m) => ({ description: m.description, amount: fromStroops(amt(m.amount)) })), platformFeePercent: feePercent, asset: code });
    step = "deploy";
    title = "Create the milestone escrow";
    payload.contractId = built.contractId ?? null;
    lines = [
      ...lines,
      { label: "Milestones", value: `${terms.length}, total ${money(total)}` },
      { label: "Held by", value: "A Trustless Work escrow contract on Stellar, not by Senda" },
      { label: "Senda fee on each payout", value: `${feePercent}%` },
      { label: "This step", value: "Creates the escrow. No money moves yet." },
    ];
  } else {
    if (!escrow?.deploy_tx) throw bad("Create the escrow for this job first.");
    if (!escrow.contract_id) {
      // The address is normally saved when the escrow is created. Recover it from the chain if it was not.
      const r = await pollSoroban(escrow.deploy_tx, 1).catch(() => null);
      const v = r?.status === "confirmed" && r.returnValue ? (scValToNative(r.returnValue as xdr.ScVal) as unknown) : null;
      if (typeof v !== "string" || !/^C[A-Z2-7]{55}$/.test(v)) throw new HttpError(409, "The escrow's address is still being confirmed. Try again in a minute.", "CONFLICT");
      await db().from("tw_escrows").update({ contract_id: v }).eq("job_id", id);
      escrow = { ...escrow, contract_id: v };
    }
    const contractId = escrow.contract_id!;
    payload.contractId = contractId;
    lines.push({ label: "Escrow contract", value: short(contractId), detail: true });

    if (b.action === "fund") {
      if (role !== "client") throw forbidden("Only the client locks the payment.");
      if (escrow.fund_tx) throw bad("The payment is already locked.");
      if (job.status !== "AWAITING_FUNDING") throw bad("This job is not waiting for funding.");
      if (signer !== escrow.client_address) throw bad("This escrow was created with a different wallet.");
      const bal = await getBalances(signer);
      if (code === "USDC") {
        if (toStroops(trim7(bal.usdc ?? "0")) < total) throw bad(`Not enough USDC. You need ${money(total)} plus a small network fee in XLM.`);
      } else if (toStroops(trim7(bal.xlmAvailable ?? "0")) < total + 5_000_000n) {
        // Half an XLM is kept aside so the network fee can still be paid.
        throw bad(`Not enough XLM. You need ${money(total)} plus a little extra for the network fee.`);
      }
      built = await buildFund({ contractId, signer, amount: fromStroops(total) });
      step = "fund";
      title = `Lock ${money(total)} in escrow`;
      lines.push({ label: "You lock", value: money(total) }, { label: "Release", value: "One milestone at a time, only when you approve it" });
    } else {
      if (!escrow.fund_tx) throw bad("The payment is not locked yet.");
      const state = await syncMilestoneJob(id).catch(() => null);
      if (!state) throw new HttpError(502, "Could not read the escrow right now. Nothing was sent. Try again in a minute.", "ESCROW_UNAVAILABLE");
      if (state.mismatch) throw bad(`This escrow can't be used: ${state.mismatch}`);
      const m = state.milestones[b.index];
      const term = terms[b.index];
      if (!m || !term) throw bad("That milestone does not exist.");
      payload.index = b.index;
      payload.label = term.description.slice(0, 60);
      lines.push({ label: `Milestone ${b.index + 1}`, value: term.description }, { label: "Amount", value: money(amt(term.amount)) });
      if (m.released) throw bad("That milestone is already paid.");
      if (m.resolved) throw bad("That milestone was already settled.");

      if (b.action === "deliver") {
        if (role !== "freelancer") throw forbidden("Only the freelancer marks work as delivered.");
        if (m.disputed) throw bad("That milestone is in dispute.");
        built = await buildDeliver({ contractId, freelancer: signer, index: b.index, evidence: b.evidence });
        title = `Mark milestone ${b.index + 1} as delivered`;
        lines.push({ label: "Your note", value: b.evidence.slice(0, 120) });
      } else if (b.action === "release") {
        if (role !== "client") throw forbidden("Only the client approves and pays a milestone.");
        if (m.disputed) throw bad("That milestone is in dispute. A mediator settles it.");
        built = await buildRelease({ contractId, client: signer, index: b.index });
        title = `Approve and pay milestone ${b.index + 1}`;
        lines.push({ label: "Paid to", value: "The freelancer, minus the fee" }, { label: "Senda fee", value: `${state.platformFee}%` });
        if (m.status !== "completed") lines.push({ label: "Note", value: "The freelancer has not marked this as delivered yet" });
      } else if (b.action === "dispute") {
        if (role !== "client" && role !== "freelancer") throw forbidden("Only the client or the freelancer can open a dispute.");
        if (m.disputed) throw bad("That milestone is already in dispute.");
        built = await buildDispute({ contractId, signer, index: b.index, reason: b.reason });
        title = `Dispute milestone ${b.index + 1}`;
        lines.push({ label: "Reason", value: b.reason.slice(0, 120) }, { label: "What happens", value: "This milestone is frozen until a mediator settles it" });
      } else {
        if (!isResolver) throw forbidden("Only Senda's mediator wallet can settle a dispute.");
        if (!m.disputed) throw bad("That milestone is not in dispute.");
        const whole = amt(term.amount);
        const share = toStroops(b.freelancerAmount || "0");
        if (share > whole) throw bad("The freelancer's share is more than the milestone.");
        built = await buildResolve({
          contractId, resolver: signer, index: b.index,
          split: [{ address: escrow.freelancer_address, amount: fromStroops(share) }, { address: escrow.client_address, amount: fromStroops(whole - share) }],
        });
        title = `Settle the dispute on milestone ${b.index + 1}`;
        lines.push({ label: "Freelancer gets", value: money(share) }, { label: "Client gets back", value: money(whole - share) });
      }
    }
  }

  const tx = parseEscrowTx(built.unsignedXdr);
  assertSafeEscrowTx(tx, { wallet: signer, step, contractId: step === "deploy" ? null : (payload.contractId as string), fundStroops: step === "fund" ? total : undefined, asset: code });
  return ok(
    await createIntent({
      caller: c, kind: "milestone_escrow", provider: "soroban", tx, payload,
      summary: { title, lines, feeNote: `Network fee up to ${feeText(tx.fee)} XLM` },
    }),
  );
});

function trim7(v: string) {
  const [w, f = ""] = v.split(".");
  return f ? `${w}.${f.slice(0, 7)}` : w;
}
