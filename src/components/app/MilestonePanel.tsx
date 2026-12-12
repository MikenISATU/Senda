"use client";

import { CheckCircle2, CircleDashed, ExternalLink, Lock, Scale } from "lucide-react";
import { Amount, Notice } from "@/components/ui/bits";
import { useDialog } from "@/components/ui/Dialogs";
import { useSession } from "@/lib/client/session";
import type { PreparedIntent } from "@/lib/client/types";
import { useTx } from "@/lib/client/useTx";

export type MilestoneTerm = { idx: number; description: string; amount: string };
export type MilestoneState = { index: number; status: string; evidence: string; approved: boolean; released: boolean; disputed: boolean; resolved: boolean; disputeReason: string };
export type MilestoneEscrow = {
  contractId: string | null; deployTx: string | null; fundTx: string | null; canResolve: boolean;
  /** What the escrow holds right now, read from Stellar. */
  held?: string | null;
  state: { balance: string; platformFee: number; mismatch: string | null; milestones: MilestoneState[] } | null;
};

type Props = {
  jobId: string; status: string; role: "client" | "freelancer" | "mediator" | "viewer";
  milestones: MilestoneTerm[]; escrow: MilestoneEscrow | null; configured: boolean; explorer: string; onChange: () => void;
  /** The job's currency. */
  asset?: string;
};

/**
 * A job paid in parts. Each milestone is held by a Trustless Work escrow
 * contract on Stellar and is paid when the client approves it.
 */
export function MilestonePanel({ jobId, status, role, milestones, escrow, configured, explorer, onChange, asset = "USDC" }: Props) {
  const { api } = useSession();
  const { run } = useTx();
  const dialog = useDialog();
  const step = (body: Record<string, unknown>) => run(() => api<PreparedIntent>(`/api/jobs/${jobId}/milestones`, { body }), { onConfirmed: onChange });

  const total = milestones.reduce((n, m) => n + Number(m.amount), 0);
  const funded = !!escrow?.fundTx;
  const states = escrow?.state?.milestones ?? [];
  const paid = milestones.reduce((n, m) => n + (states[m.idx]?.released ? Number(m.amount) : 0), 0);
  const party = role === "client" || role === "freelancer";

  async function deliver(i: number) {
    const evidence = await dialog.ask({ title: `Deliver milestone ${i + 1}`, message: "Say what you delivered, or paste a link to it. The client sees this before paying.", label: "What you delivered", placeholder: "Link or short note", minLength: 3, maxLength: 500, confirmLabel: "Continue" });
    if (evidence) step({ action: "deliver", index: i, evidence });
  }
  async function dispute(i: number) {
    const reason = await dialog.ask({ title: `Dispute milestone ${i + 1}`, message: "This freezes the milestone until Senda's mediator settles it. The other milestones are not affected.", label: "What went wrong", minLength: 5, maxLength: 500, confirmLabel: "Continue", tone: "danger" });
    if (reason) step({ action: "dispute", index: i, reason });
  }
  async function resolve(i: number, amount: string) {
    const share = await dialog.ask({ title: `Settle milestone ${i + 1}`, message: `This milestone holds ${Number(amount)} ${asset}. Enter the freelancer's share. The rest goes back to the client.`, label: `Freelancer's share (${asset})`, placeholder: "0", minLength: 1, maxLength: 20, confirmLabel: "Continue" });
    if (share !== null) step({ action: "resolve", index: i, freelancerAmount: share.trim() });
  }

  return (
    <section className="sheet p-5" aria-labelledby="ms-h">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="ms-h" className="text-lg font-semibold">Milestones</h2>
        <p className="text-sm text-slate"><Amount value={paid.toFixed(7)} decimals={2} /> of <Amount value={total.toFixed(7)} asset={asset} decimals={2} /> paid</p>
      </div>
      <p className="mt-1 text-sm text-slate">Paid one part at a time. The money is held by a <a className="link" href="https://www.trustlesswork.com" target="_blank" rel="noreferrer">Trustless Work</a> escrow contract on Stellar, not by Senda.</p>

      {escrow?.state?.mismatch && <div className="mt-3"><Notice tone="danger">This escrow does not match the job, so Senda will not use it. {escrow.state.mismatch}</Notice></div>}

      {status === "AWAITING_FUNDING" && role === "client" && (
        !configured ? <div className="mt-3"><Notice tone="warn">Milestone payments are not switched on yet.</Notice></div> : (
          <ol className="mt-4 space-y-2">
            <li className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line px-3.5 py-3">
              <span className="min-w-0"><b>1. Create the escrow.</b> <span className="text-slate">Sets up the contract for this job. No money moves.</span></span>
              {escrow?.deployTx ? <span className="inline-flex items-center gap-1 text-sm font-semibold text-mint-deep"><CheckCircle2 size={16} aria-hidden /> Done</span> : <button className="btn-primary" onClick={() => step({ action: "deploy" })}>Create escrow</button>}
            </li>
            <li className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line px-3.5 py-3">
              <span className="min-w-0"><b>2. Lock the payment.</b> <span className="text-slate">Moves the full amount into the escrow.</span></span>
              <button className="btn-primary" disabled={!escrow?.deployTx} onClick={() => step({ action: "fund" })}><Lock size={16} aria-hidden /> Lock <Amount value={total.toFixed(7)} decimals={2} /> {asset}</button>
            </li>
          </ol>
        )
      )}
      {status === "AWAITING_FUNDING" && role === "freelancer" && <p className="mt-3">Waiting for the client to lock the payment. Don't start until it is locked.</p>}

      <ul className="mt-4 divide-y divide-line rounded-xl border border-line">
        {milestones.map((m) => {
          const s = states[m.idx];
          const label = s?.released ? "Paid" : s?.resolved ? "Settled" : s?.disputed ? "In dispute" : s?.status === "completed" ? "Delivered" : funded ? "Not delivered yet" : "Waiting for payment lock";
          const tone = s?.released || s?.resolved ? "bg-mint-soft text-mint-deep" : s?.disputed ? "bg-danger-soft text-danger" : s?.status === "completed" ? "bg-cobalt-soft text-ink" : "bg-cloud text-slate";
          const open = funded && s && !s.released && !s.resolved;
          return (
            <li key={m.idx} className="px-3.5 py-3">
              <div className="flex items-start justify-between gap-3">
                <p className="min-w-0"><span className="text-slate">{m.idx + 1}.</span> <span className="font-semibold">{m.description}</span></p>
                <p className="shrink-0 font-semibold"><Amount value={m.amount} asset={asset} decimals={2} /></p>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-sm font-semibold ${tone}`}>
                  {s?.released || s?.resolved ? <CheckCircle2 size={14} aria-hidden /> : s?.disputed ? <Scale size={14} aria-hidden /> : <CircleDashed size={14} aria-hidden />} {label}
                </span>
                {open && !s.disputed && role === "freelancer" && s.status !== "completed" && <button className="btn-primary" onClick={() => deliver(m.idx)}>Mark as delivered</button>}
                {open && !s.disputed && role === "client" && <button className={s.status === "completed" ? "btn-primary" : "btn-outline"} onClick={() => step({ action: "release", index: m.idx })}>Approve and pay</button>}
                {open && !s.disputed && party && <button className="btn-ghost text-danger" onClick={() => dispute(m.idx)}>Dispute</button>}
                {open && s.disputed && escrow?.canResolve && <button className="btn-primary" onClick={() => resolve(m.idx, m.amount)}>Settle dispute</button>}
              </div>
              {s?.evidence && <p className="mt-2 break-words text-sm"><span className="text-slate">Delivered: </span>{s.evidence}</p>}
              {s?.disputed && <p className="mt-2 break-words text-sm text-slate">{s.disputeReason ? `Dispute: ${s.disputeReason}. ` : ""}Senda's mediator will split this milestone between you.</p>}
            </li>
          );
        })}
      </ul>

      {escrow?.contractId && (
        <dl className="mt-4 divide-y divide-line rounded-xl border border-line text-sm">
          <Row k="Public record" v={<a className="link inline-flex items-center gap-1" href={`${explorer}/contract/${escrow.contractId}`} target="_blank" rel="noreferrer">{escrow.contractId.slice(0, 6)}...{escrow.contractId.slice(-6)} <ExternalLink size={12} aria-hidden /></a>} />
          {(escrow.held ?? escrow.state?.balance) != null && <Row k="Held in escrow now" v={<Amount value={(escrow.held ?? escrow.state?.balance)!} asset={asset} decimals={2} />} />}
          {escrow.state && <Row k="Fee on each payout" v={`${escrow.state.platformFee}%`} />}
          {escrow.fundTx && <Row k="Lock receipt" v={<a className="link" href={`${explorer}/tx/${escrow.fundTx}`} target="_blank" rel="noreferrer">{escrow.fundTx.slice(0, 10)}...</a>} />}
        </dl>
      )}
    </section>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return <div className="flex items-start justify-between gap-4 px-3.5 py-2.5"><dt className="text-slate">{k}</dt><dd className="text-right font-semibold">{v}</dd></div>;
}
