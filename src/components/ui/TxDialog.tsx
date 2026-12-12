"use client";

import { CheckCircle2, ExternalLink, FlaskConical, ShieldCheck, XCircle } from "lucide-react";
import type { TxState } from "@/lib/client/useTx";
import { friendlyError } from "@/lib/client/errors";
import { tidyAmounts } from "@/lib/stellar/amount";
import { ErrorNote } from "./ErrorNote";
import { Modal } from "./Modal";
import { Notice, Spinner } from "./bits";

const PAYMENT_KINDS = ["payment", "tip", "purchase"];

/**
 * The one review-and-confirm screen for every money movement. It shows what a person
 * needs to decide (who, how much, fees) in plain words. Technical facts such as
 * contract addresses and the transaction reference stay available under "More details".
 */
export function TxDialog({ state, onConfirm, onClose, onRecheck }: { state: TxState; onConfirm: () => void; onClose: () => void; onRecheck: () => void }) {
  const open = state.phase !== "idle";
  const busy = state.phase === "preparing" || state.phase === "signing" || state.phase === "submitting";
  const s = state.intent?.summary;
  const st = state.status;
  const main = s?.lines.filter((l) => !l.detail) ?? [];
  const extra = s?.lines.filter((l) => l.detail) ?? [];
  const testMode = !!s && /^test/i.test(s.network);
  const title =
    state.phase === "done" && st?.status === "confirmed" ? "Done"
    : state.phase === "done" && st?.status === "failed" ? "It didn't go through"
    : state.phase === "done" ? "Almost there"
    : state.phase === "error" ? (state.problem?.title ?? "This can't be done right now")
    : s?.title ?? "Preparing";
  return (
    <Modal open={open} onClose={onClose} title={title} dismissable={!busy}>
      <div aria-live="polite" className="space-y-4">
        {state.phase === "preparing" && <Spinner label="Getting it ready" />}

        {s && (state.phase === "review" || state.phase === "signing" || state.phase === "submitting") && (
          <>
            <dl className="divide-y divide-line rounded-xl border border-line">
              {main.map((l) => (
                <div key={l.label} className="flex items-start justify-between gap-4 px-3.5 py-2.5">
                  <dt className="text-sm text-slate">{l.label}</dt>
                  <dd className="tabular text-right text-sm font-semibold break-words">{l.value}</dd>
                </div>
              ))}
            </dl>
            <div className="space-y-1.5 text-sm text-slate">
              <p>{tidyAmounts(s.feeNote)}.</p>
              {testMode && <p className="flex items-center gap-1.5"><FlaskConical size={15} aria-hidden className="shrink-0" /> Test mode. No real money moves.</p>}
              <p className="flex items-start gap-1.5"><ShieldCheck size={15} aria-hidden className="mt-0.5 shrink-0 text-mint-deep" /> Nothing is sent until you confirm, and it can't be changed after that.</p>
            </div>
            {extra.length > 0 && (
              <details className="text-sm text-slate">
                <summary className="cursor-pointer select-none font-semibold">More details</summary>
                <dl className="mt-2 space-y-1.5">
                  {extra.map((l) => (
                    <div key={l.label} className="flex items-start justify-between gap-4">
                      <dt>{l.label}</dt>
                      <dd className="tabular text-right break-all">{l.value}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            )}
            {state.error && <ErrorNote compact error={state.problem ?? state.error} />}
            {busy ? (
              <Spinner label={state.phase === "signing" ? "Approving" : "Sending. This takes a few seconds."} />
            ) : (
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button className="btn-ghost" onClick={onClose}>Cancel</button>
                <button className="btn-primary" onClick={onConfirm}>Confirm</button>
              </div>
            )}
          </>
        )}

        {state.phase === "error" && (
          <>
            <ErrorNote error={state.problem ?? state.error} />
            <div className="flex justify-end"><button className="btn-outline w-full sm:w-auto" onClick={onClose}>Close</button></div>
          </>
        )}

        {state.phase === "done" && (
          <>
            {st?.status === "confirmed" && (
              <div className="flex flex-col items-center gap-2 py-2 text-center">
                <CheckCircle2 size={44} aria-hidden className="text-mint-deep" />
                <p className="text-lg font-semibold">{PAYMENT_KINDS.includes(st.kind) ? "Payment complete." : "All done."}</p>
                {st.summary?.title && <p className="text-sm text-slate">{st.summary.title}</p>}
              </div>
            )}
            {st?.status === "failed" && (
              <>
                <p className="flex items-center gap-2 font-semibold text-danger"><XCircle aria-hidden /> It didn't go through</p>
                <ErrorNote compact error={friendlyError(new Error(st.error ?? "The network rejected this payment. No money moved."), { fromServer: true })} />
              </>
            )}
            {(!st || st.status === "submitted") && (
              <Notice tone="warn">Sent, but not confirmed yet. Don't send it again. Check back in a moment.</Notice>
            )}
            {state.error && <ErrorNote compact error={state.problem ?? state.error} />}
            {(st?.explorerUrl || st?.hash) && (
              <details className="text-sm text-slate">
                <summary className="cursor-pointer select-none font-semibold">Receipt</summary>
                <div className="mt-2 space-y-1.5">
                  {st.explorerUrl && (
                    <a className="link inline-flex items-center gap-1.5" href={st.explorerUrl} target="_blank" rel="noreferrer">
                      See the public record <ExternalLink size={14} aria-hidden />
                    </a>
                  )}
                  {st.hash && <p className="tabular break-all">Reference {st.hash.slice(0, 8)}...{st.hash.slice(-8)}</p>}
                </div>
              </details>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              {(!st || st.status === "submitted") && <button className="btn-outline" onClick={onRecheck}>Check status</button>}
              <button className="btn-ink" onClick={onClose}>Done</button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
