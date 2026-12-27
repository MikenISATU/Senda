"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { Notice, shortAddr } from "@/components/ui/bits";
import { friendlyError } from "@/lib/client/errors";
import { useSession } from "@/lib/client/session";
import type { IntentStatus, PreparedIntent } from "@/lib/client/types";
import { useSignHash } from "@/lib/client/useSignHash";
import { useTx } from "@/lib/client/useTx";
import { handleProblem, tidyHandle, type Week1HandOver, type Week1TransferCode, type Week1Version } from "@/lib/week1";

/** Part of the Week 1 test pages (components/app/Week1Test): what can be done with a handle once it is held. */
type Recorder = (what: string) => (s: IntentStatus) => void;
const AtField = ({ id, value, onChange, describedBy, placeholder = "username" }: { id: string; value: string; onChange: (v: string) => void; describedBy?: string; placeholder?: string }) => (
  <div className="relative min-w-0 flex-1 basis-56">
    <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-slate">@</span>
    <input id={id} className="field" style={{ paddingLeft: "2rem" }} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} maxLength={41} autoCapitalize="none" autoComplete="off" spellCheck={false} aria-describedby={describedBy} />
  </div>
);

/**
 * What the holder of a handle can do with it: the registry's update, transfer and release.
 * `update` is the one call that differs between the two test pages: on page 2 (the registry in use) it
 * renames the handle, on page 1 (the first registry) it points the handle at another wallet.
 * Update and release are one signature each and go through the usual review screen.
 * Transfer needs both people, so the holder approves here first and the other person accepts with a code.
 *
 * The three actions are shown on both registries even before a handle is held, switched off and with a line
 * saying why, so the two registries can be compared at a glance. They switch on once the wallet holds a handle
 * on the registry being looked at.
 */
export function HandleTools({ version, handle, wallet, renameAt, pointsTo, pointsToUsername, record, onChanged }: {
  version: Week1Version;
  /** The handle this wallet holds on this registry, or null when it holds none yet (the actions are then switched off). */
  handle: string | null; wallet: string;
  /** Page 2: when the handle can next be renamed. */
  renameAt: string | null;
  /** Page 1: the wallet the handle points at, and its Senda name when it has one. */
  pointsTo: string | null; pointsToUsername: string | null;
  record: Recorder; onChanged: () => void;
}) {
  const { api } = useSession();
  const { run } = useTx();
  const signHash = useSignHash();
  const [newName, setNewName] = useState("");
  const [pointAt, setPointAt] = useState("");
  const [giveTo, setGiveTo] = useState("");
  const [review, setReview] = useState<Week1HandOver | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [made, setMade] = useState<Week1TransferCode | null>(null);
  const [copied, setCopied] = useState(false);
  const [sure, setSure] = useState(false);

  const start = async () => {
    setProblem(null); setMade(null); setReview(null); setBusy(true);
    try { setReview(await api<Week1HandOver>("/api/week1", { body: { v: version, action: "give", username: giveTo } })); }
    catch (e) { setProblem(friendlyError(e).message); }
    finally { setBusy(false); }
  };
  const approve = async () => {
    if (!review) return;
    setProblem(null); setBusy(true);
    try {
      // The wallet signs the approval described on screen. It is not a payment and nothing is sent to Stellar here.
      const signature = await signHash(review.signer, review.hash);
      setMade(await api<Week1TransferCode>("/api/week1", { body: { v: version, action: "give_signed", approval: review.approval, signature } }));
      setReview(null);
    } catch (e) { setProblem(friendlyError(e).message || "Nothing was approved. Try again."); }
    finally { setBusy(false); }
  };
  const locked = !handle;
  /** How the handle is named in the help lines: its own name once held, plain words before. */
  const at = handle ? `@${handle}` : "your handle";
  const wanted = tidyHandle(newName);
  // The registry allows a rename straight after a claim, then again 7 days after the last one.
  const waitUntil = renameAt && new Date(renameAt).getTime() > Date.now() ? new Date(renameAt) : null;
  const renameBlock = waitUntil ? "wait" : !wanted ? "empty" : handleProblem(wanted) ?? (wanted === handle ? "That is already your handle." : null);
  const copy = async () => { if (!made) return; try { await navigator.clipboard.writeText(made.code); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* the code stays on screen to copy by hand */ } };

  return (
    <div className="space-y-5 rounded-2xl border border-line p-4" data-handle-tools={locked ? "locked" : "open"}>
      <div>
        <h3 className="font-semibold">Manage {at}</h3>
        {locked && <p className="mt-1 text-sm text-slate" data-tools-locked>Your wallet holds no handle on this registry yet. Claim one above and these three actions switch on.</p>}
        {version === 1 && handle && (
          <p className="mt-1 text-sm text-slate" data-points-to>
            Payments to @{handle} go to {!pointsTo || pointsTo === wallet ? "your wallet" : <>{pointsToUsername ? <b className="text-ink">@{pointsToUsername}</b> : "wallet"} <span className="tabular">{shortAddr(pointsTo)}</span></>}.
          </p>
        )}
      </div>

      {/* A switched-off fieldset switches off every box and button inside it, for the keyboard and screen readers too. */}
      <fieldset disabled={locked} className={`m-0 min-w-0 space-y-5 border-0 p-0 ${locked ? "opacity-60" : ""}`}>
      {version === 1 ? (
        <form className="space-y-2" data-handle-update onSubmit={(e) => { e.preventDefault(); if (!tidyHandle(pointAt)) return; run(() => api<PreparedIntent>("/api/week1", { body: { v: 1, action: "repoint", username: pointAt } }), { onConfirmed: (s) => { record(`Pointed @${handle} at @${tidyHandle(pointAt)}`)(s); setPointAt(""); onChanged(); } }); }}>
          <label className="label" htmlFor="w1-up">Point it at another person&apos;s wallet</label>
          <div className="flex flex-wrap gap-2">
            <AtField id="w1-up" value={pointAt} onChange={setPointAt} describedBy="w1-up-help" />
            <button className="btn-outline" disabled={!tidyHandle(pointAt)}>Change where it points</button>
          </div>
          <p id="w1-up-help" className="hint">This is <span className="tabular">update</span> on the first registry. Only where payments go changes. You still own {at}. Type your own username to point it back at yourself.</p>
        </form>
      ) : (
        <form className="space-y-2" data-handle-update onSubmit={(e) => { e.preventDefault(); if (renameBlock) return; run(() => api<PreparedIntent>("/api/week1", { body: { v: 2, action: "update", handle: wanted } }), { onConfirmed: (s) => { record(`Renamed @${handle} to @${wanted}`)(s); setNewName(""); onChanged(); } }); }}>
          <label className="label" htmlFor="w1-up">Change your handle</label>
          <div className="flex flex-wrap gap-2">
            <AtField id="w1-up" value={newName} onChange={setNewName} describedBy="w1-up-help" placeholder="new handle" />
            <button className="btn-outline" disabled={!!renameBlock}>Rename</button>
          </div>
          <p id="w1-up-help" className={`hint ${wanted && renameBlock ? "text-danger" : ""}`} data-rename-help>
            {waitUntil
              ? <>You renamed this handle recently. You can rename it again on {waitUntil.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}.</>
              : wanted && renameBlock ? renameBlock : <>This is <span className="tabular">update</span> on the registry in use. Nobody can claim {at} for 30 days after you leave it, including you. After a rename you wait 7 days before the next one.</>}
          </p>
        </form>
      )}

      <form className="space-y-2" data-handle-give onSubmit={(e) => { e.preventDefault(); if (tidyHandle(giveTo) && !busy) void start(); }}>
        <label className="label" htmlFor="w1-give">Give it to another person</label>
        <div className="flex flex-wrap gap-2">
          <AtField id="w1-give" value={giveTo} onChange={(v) => { setGiveTo(v); setReview(null); }} describedBy="w1-give-help" />
          <button className="btn-outline" disabled={!tidyHandle(giveTo) || busy}>Start the hand-over</button>
        </div>
        <p id="w1-give-help" className="hint">The contract needs both of you to sign. You approve first and get a transfer code. They accept with it from their own account.</p>
        {problem && <Notice tone="warn">{problem}</Notice>}
        {review && (
          <div className="space-y-3 rounded-2xl bg-cobalt-soft p-4" role="group" aria-labelledby="w1-give-review" data-give-review>
            <p id="w1-give-review" className="font-semibold">Approve giving @{review.handle} to @{review.to}?</p>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              <li>Your wallet signs an approval of this one hand-over, to wallet <span className="tabular">{shortAddr(review.toWallet)}</span>. It is not a payment, and nothing changes on Stellar yet.</li>
              <li>You get a transfer code that only @{review.to} can use, for about {review.validMinutes} minutes.</li>
              <li>The code cannot be taken back once you send it. When they accept, @{review.handle} is theirs.</li>
            </ul>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-primary" onClick={approve} disabled={busy}>{busy ? "Waiting for your wallet..." : "Approve with my wallet"}</button>
              <button type="button" className="btn-ghost" onClick={() => setReview(null)} disabled={busy}>Cancel</button>
            </div>
          </div>
        )}
        {made && (
          <Notice tone="success">
            <b>Approved.</b> Send this transfer code to {made.to ? <>@{made.to}</> : <span className="tabular">{shortAddr(made.toWallet)}</span>}. They open this page in their own account and paste it under &quot;Accept a handle&quot;.
            <span className="tabular mt-2 block max-h-32 overflow-auto break-all rounded-xl bg-white p-3 text-xs text-ink" data-transfer-code>{made.code}</span>
            <button type="button" className="btn-outline mt-2" onClick={copy}>{copied ? <><Check size={16} aria-hidden /> Copied</> : <><Copy size={16} aria-hidden /> Copy the code</>}</button>
            <span className="mt-2 block text-sm">@{made.handle} is still yours until they accept. The code stops working after about an hour.</span>
          </Notice>
        )}
      </form>

      <div className="space-y-2" data-handle-release>
        <p className="label">Give it up</p>
        {!sure ? <button type="button" className="btn-outline" onClick={() => setSure(true)}>Give up {at}</button> : (
          <div className="space-y-3 rounded-2xl bg-danger-soft p-4" role="group" aria-label={`Give up @${handle}`}>
            <p className="text-sm text-danger"><b>Nobody can claim @{handle} for 30 days, including you.</b> Your wallet can claim a different handle straight away.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-danger" onClick={() => run(() => api<PreparedIntent>("/api/week1", { body: { v: version, action: "release" } }), { onConfirmed: (s) => { record(`Gave up @${handle}`)(s); setSure(false); onChanged(); } })}>Yes, give it up</button>
              <button type="button" className="btn-ghost" onClick={() => setSure(false)}>Keep it</button>
            </div>
          </div>
        )}
      </div>
      </fieldset>
    </div>
  );
}

/** The other half of a hand-over: the person receiving a handle pastes the code and signs the transaction. */
export function TakeHandle({ version, record, onChanged }: { version: Week1Version; record: Recorder; onChanged: () => void }) {
  const { api } = useSession();
  const { run } = useTx();
  const [code, setCode] = useState("");
  return (
    <form className="space-y-2 rounded-2xl border border-line p-4" data-take-handle onSubmit={(e) => { e.preventDefault(); if (!code.trim()) return; run(() => api<PreparedIntent>("/api/week1", { body: { v: version, action: "take", code: code.trim() } }), { onConfirmed: (s) => { record("Accepted a handle")(s); setCode(""); onChanged(); } }); }}>
      <label className="label" htmlFor="w1-code">Accept a handle from someone</label>
      <textarea id="w1-code" className="field tabular text-xs" style={{ height: "7.5rem", paddingTop: "0.75rem", paddingBottom: "0.75rem" }} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Paste the transfer code they sent you" autoCapitalize="none" autoComplete="off" spellCheck={false} aria-describedby="w1-code-help" />
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-outline" disabled={!code.trim()}>Accept the handle</button>
        <p id="w1-code-help" className="hint" style={{ marginTop: 0 }}>You will see which handle it is, and who it is from, before you sign.</p>
      </div>
    </form>
  );
}
