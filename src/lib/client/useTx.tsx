"use client";

import { useSignRawHash } from "@privy-io/react-auth/extended-chains";
import { createContext, useCallback, useContext, useRef, useState } from "react";
import { useActivity } from "@/components/ui/Activity";
import { TxDialog } from "@/components/ui/TxDialog";
import { friendlyError, logError, type Friendly } from "./errors";
import { useSession } from "./session";
import type { IntentStatus, PreparedIntent } from "./types";

type Phase = "idle" | "preparing" | "review" | "signing" | "submitting" | "done" | "error";
/** `error` is always written for a person; `problem` carries the code and details behind it. */
export type TxState = { phase: Phase; intent: PreparedIntent | null; status: IntentStatus | null; error: string | null; problem?: Friendly | null };

/**
 * `background`: once the person has confirmed, the pop-up closes and the sending carries on behind a small
 * line at the bottom of the screen, so the page can be scrolled and used meanwhile. A confirmed result is
 * shown on that line. Anything else (refused, or not confirmed yet) brings the pop-up back, so it is not missed.
 */
type RunOpts = { onConfirmed?: (s: IntentStatus) => void; background?: { sending: string; done: string } };
type Ctx = { run: (prepare: () => Promise<PreparedIntent>, opts?: RunOpts) => void };
const TxCtx = createContext<Ctx | null>(null);
const HIDDEN: TxState = { phase: "idle", intent: null, status: null, error: null };

/**
 * One flow for every money movement:
 *   server prepares -> user reviews the exact summary -> Privy signs the tx hash
 *   -> server verifies signature against the stored tx and submits -> poll until final.
 * The UI never shows "success" until the server reports on-chain confirmation.
 */
export function TxProvider({ children }: { children: React.ReactNode }) {
  const { api } = useSession();
  const { signRawHash } = useSignRawHash();
  const activity = useActivity();
  const [state, setState] = useState<TxState>({ phase: "idle", intent: null, status: null, error: null });
  // True while a payment is being sent behind the small line: the pop-up is put away, not finished.
  const [tucked, setTucked] = useState(false);
  const prepareRef = useRef<(() => Promise<PreparedIntent>) | null>(null);
  const cbRef = useRef<((s: IntentStatus) => void) | undefined>(undefined);
  const bgRef = useRef<RunOpts["background"]>(undefined);
  // Counts the payments started here, so one finishing in the background never writes over a newer one on screen.
  const flow = useRef(0);

  const run: Ctx["run"] = useCallback(async (prepare, opts) => {
    flow.current += 1;
    prepareRef.current = prepare;
    cbRef.current = opts?.onConfirmed;
    bgRef.current = opts?.background;
    setTucked(false);
    setState({ phase: "preparing", intent: null, status: null, error: null });
    try {
      const intent = await prepare();
      setState({ phase: "review", intent, status: null, error: null });
    } catch (e) {
      const problem = friendlyError(e);
      logError("payment:prepare", problem);
      setState({ phase: "error", intent: null, status: null, error: problem.message, problem });
    }
  }, []);

  const confirm = useCallback(async () => {
    const intent = state.intent;
    if (!intent) return;
    if (Date.parse(intent.expiresAt) < Date.now()) {
      const problem = friendlyError(new Error("expired"));
      setState((s) => ({ ...s, phase: "error", error: problem.message, problem }));
      return;
    }
    setState((s) => ({ ...s, phase: "signing", error: null, problem: null }));
    let signature: string;
    try {
      ({ signature } = await signRawHash({ address: intent.signer, chainType: "stellar", hash: `0x${intent.hash}` }));
    } catch (e) {
      // Nothing has been sent yet, so this is always safe to retry.
      const problem = friendlyError(e);
      if (problem.code === "UNKNOWN") Object.assign(problem, { code: "WALLET-FAILED", title: "Your wallet couldn't approve this", message: "Nothing was sent. Try again. If it keeps happening, close Senda and open it again." });
      logError("payment:sign", problem);
      setState((s) => ({ ...s, phase: "review", error: problem.message, problem }));
      return;
    }
    setState((s) => ({ ...s, phase: "submitting", error: null, problem: null }));
    // From here on this payment is its own: its callback and its line are kept, whatever is started next.
    const mine = flow.current;
    const onConfirmed = cbRef.current;
    const bg = bgRef.current;
    const line = bg ? activity.start(bg.sending) : null;
    if (bg) setTucked(true);
    /** Back on screen with its result, unless the person has started another payment meanwhile. */
    const bringBack = (fallback: string) => {
      if (!line) return;
      if (flow.current === mine) { line.remove(); setTucked(false); } else line.fail(fallback);
    };
    try {
      let st = await api<IntentStatus>("/api/tx/submit", { body: { intentId: intent.intentId, signature } });
      for (let i = 0; i < 20 && st.status === "submitted"; i++) {
        await new Promise((r) => setTimeout(r, Math.min(1500 * (i + 1), 6000)));
        st = await api<IntentStatus>(`/api/tx/${intent.intentId}`);
      }
      if (line && bg && st.status === "confirmed") {
        // Sent and confirmed: said on the small line, with the receipt. No pop-up to close.
        line.done(bg.done, st.explorerUrl ? { href: st.explorerUrl, label: "Receipt" } : null);
        if (flow.current === mine) { setTucked(false); setState({ phase: "idle", intent: null, status: null, error: null }); }
        onConfirmed?.(st);
        return;
      }
      if (flow.current === mine) setState((s) => ({ ...s, phase: "done", status: st }));
      bringBack(st.status === "failed" ? "It didn't go through. No money moved." : "Sent, but not confirmed yet. Don't send it again. Check your wallet in a moment.");
      if (st.status === "confirmed") onConfirmed?.(st);
      // The pop-up already says why in plain words (for example a swap limit); this is the same reason for the console.
      if (st.status === "failed") console.warn("[senda] TX-FAILED in payment:result", { detail: st.error, kind: st.kind, intentId: st.intentId, at: new Date().toISOString() });
    } catch (e) {
      // Uncertain: keep the original intent; the user can re-check, never re-sign blindly.
      const problem = friendlyError(e, { moneyMayHaveMoved: true });
      logError("payment:submit", problem, { intentId: intent.intentId });
      if (flow.current === mine) setState((s) => ({ ...s, phase: "done", status: s.status, error: problem.message, problem }));
      bringBack("Sent, but the result is not known yet. Don't send it again. Check your wallet in a moment.");
    }
  }, [api, signRawHash, state.intent, activity]);

  const recheck = useCallback(async () => {
    if (!state.intent) return;
    try {
      const st = await api<IntentStatus>(`/api/tx/${state.intent.intentId}`);
      setState((s) => ({ ...s, status: st, error: null, problem: null }));
      if (st.status === "confirmed") cbRef.current?.(st);
    } catch (e) {
      const problem = friendlyError(e, { moneyMayHaveMoved: true });
      setState((s) => ({ ...s, error: problem.message, problem }));
    }
  }, [api, state.intent]);

  const close = useCallback(() => { setTucked(false); setState({ phase: "idle", intent: null, status: null, error: null }); }, []);

  return (
    <TxCtx.Provider value={{ run }}>
      {children}
      <TxDialog state={tucked ? HIDDEN : state} onConfirm={confirm} onClose={close} onRecheck={recheck} />
    </TxCtx.Provider>
  );
}

export function useTx() {
  const v = useContext(TxCtx);
  if (!v) throw new Error("useTx outside TxProvider");
  return v;
}
