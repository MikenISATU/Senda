"use client";

import { ActionError } from "@/components/ui/Dialogs";
import { ListSkeleton } from "@/components/ui/Loading";
import { CheckCircle2, FileCheck2, HandCoins, Paperclip, Send, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Notice, timeAgo } from "@/components/ui/bits";
import { useSession } from "@/lib/client/session";
import { supabaseBrowser } from "@/lib/client/supabase";
import type { PreparedIntent, PublicProfile } from "@/lib/client/types";
import { useTx } from "@/lib/client/useTx";
import { uploadFile } from "@/lib/client/upload";
import { tidyAmounts } from "@/lib/stellar/amount";
import type { ReactionCount, ReactionKey } from "@/lib/reactions";
import { applyReaction, ReactionChips, ReactionPicker } from "./Reactions";

type Att = { id: string; file_name: string; mime: string; size_bytes: number; sha256: string | null; is_evidence: boolean };
type PayReq = { id: string; requester_id: string; payer_id: string; asset: "XLM" | "USDC"; amount: string; note: string; status: "open" | "paid" | "declined" | "cancelled"; tx_hash: string | null };
type M = { id: string; sender_id: string | null; kind: "text" | "proof" | "system" | "request"; body: string; created_at: string; attachments: Att[]; request?: PayReq | null; reactions?: ReactionCount[] };
type R = { conversation: { id: string; kind: string; job_id: string | null; jobs: { title: string; status: string } | null }; members: PublicProfile[]; messages: M[] };

/** Per-conversation chat. Realtime via Supabase (RLS-scoped JWT) when configured, else 4s polling. */
export function Chat({ id, onAttachmentsReady }: { id: string; onAttachmentsReady?: (atts: Att[]) => void }) {
  const { api, profile, supabaseToken, config } = useSession();
  const [data, setData] = useState<R | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [pending, setPending] = useState<Att[]>([]);
  const [busy, setBusy] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const { run } = useTx();
  // The money panel under the messages: closed, paying the other person, or asking them for money.
  const [money, setMoney] = useState<null | "pay" | "request">(null);
  const [reqAmount, setReqAmount] = useState("");
  const [reqAsset, setReqAsset] = useState<"USDC" | "XLM">("USDC");
  const [reqNote, setReqNote] = useState("");

  const loaded = useRef(false);
  const load = useCallback(async () => {
    try { setData(await api<R>(`/api/conversations/${id}/messages`)); loaded.current = true; }
    // Only the first load reports a problem. Later refreshes fail quietly (the offline bar covers that) so a pop-up never repeats.
    catch (e) { if (!loaded.current) setErr((e as Error).message); }
  }, [api, id]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [data?.messages.length]);

  useEffect(() => {
    const sb = supabaseBrowser();
    if (sb && supabaseToken) {
      sb.realtime.setAuth(supabaseToken);
      const ch = sb.channel(`conv:${id}`).on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: `conversation_id=eq.${id}` }, () => load()).subscribe();
      return () => { sb.removeChannel(ch); };
    }
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [id, load, supabaseToken]);

  // Reactions from the other person show up live. Kept on its own channel so chat itself never depends on it.
  useEffect(() => {
    const sb = supabaseBrowser();
    if (!sb || !supabaseToken) return;
    const ch = sb.channel(`conv-react:${id}`).on("postgres_changes", { event: "*", schema: "public", table: "message_reactions", filter: `conversation_id=eq.${id}` }, () => load()).subscribe();
    return () => { sb.removeChannel(ch); };
  }, [id, load, supabaseToken]);

  /** Shows the reaction at once, then saves it. If saving fails the real state is loaded back. */
  async function react(m: M, key: ReactionKey) {
    setData((d) => (d ? { ...d, messages: d.messages.map((x) => (x.id === m.id ? { ...x, reactions: applyReaction(x.reactions, key) } : x)) } : d));
    try { await api(`/api/conversations/${id}/messages/${m.id}/reactions`, { body: { reaction: key } }); }
    catch (x) { setErr((x as Error).message); load(); }
  }

  useEffect(() => { onAttachmentsReady?.(pending); }, [pending, onAttachmentsReady]);

  async function attach(files: FileList | null) {
    if (!files) return;
    setBusy(true); setErr(null);
    try {
      for (const f of Array.from(files).slice(0, 5)) {
        const s = await uploadFile(api, f, "chat", id);
        const a = await api<Att>(`/api/conversations/${id}/attachments`, { body: { path: s.path, fileName: f.name, mime: f.type || "application/octet-stream" } });
        setPending((p) => [...p, a]);
      }
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim() && !pending.length) return;
    setBusy(true);
    try {
      await api(`/api/conversations/${id}/messages`, { body: { body: text, attachmentIds: pending.map((p) => p.id) } });
      setText(""); setPending([]); load();
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }

  async function requestMoney(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      await api(`/api/conversations/${id}/requests`, { body: { amount: reqAmount, asset: reqAsset, note: reqNote } });
      setMoney(null); setReqAmount(""); setReqNote(""); load();
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }

  /** Pay the other person directly. They review and confirm it like any other payment. */
  function payNow() {
    setErr(null);
    const payment = { amount: reqAmount.trim(), asset: reqAsset, note: reqNote, idempotencyKey: crypto.randomUUID() };
    setMoney(null);
    run(() => api<PreparedIntent>(`/api/conversations/${id}/pay`, { body: payment }), { onConfirmed: () => { setReqAmount(""); setReqNote(""); setTimeout(load, 600); } });
  }

  async function act(r: PayReq, action: "pay" | "decline" | "cancel") {
    setErr(null);
    if (action === "pay") {
      run(() => api<PreparedIntent>(`/api/requests/${r.id}`, { body: { action, idempotencyKey: crypto.randomUUID() } }), { onConfirmed: () => setTimeout(load, 600) });
      return;
    }
    try { await api(`/api/requests/${r.id}`, { body: { action } }); load(); } catch (x) { setErr((x as Error).message); }
  }

  async function open(a: Att) {
    const r = await api<{ url: string }>(`/api/attachments/${a.id}`);
    window.open(r.url, "_blank", "noopener");
  }

  if (!data) return err ? <Notice tone="danger">{err}</Notice> : <div className="p-4"><ListSkeleton rows={4} label="Loading messages" /></div>;
  const name = (sid: string | null) => data.members.find((m) => m.id === sid)?.username;
  const me = profile?.username;
  const other = data.members.find((m) => m.id !== profile?.id)?.username;
  const sendFee = config?.sendFeeBps ? `${(config.sendFeeBps / 100).toFixed(2).replace(/\.?0+$/, "")}%` : null;

  return (
    <div className="flex min-h-[60dvh] flex-col">
      {data.conversation.jobs && (
        <Link href={`/jobs/${data.conversation.job_id}`} className="block border-b border-line bg-white px-4 py-2 text-sm hover:underline md:px-6">
          Job: <b>{data.conversation.jobs.title}</b> <span className="text-slate">({data.conversation.jobs.status.replaceAll("_", " ").toLowerCase()})</span>
        </Link>
      )}
      <ol className="flex-1 space-y-3 px-4 py-4 md:px-6" aria-live="polite">
        {data.messages.length === 0 && <li className="text-center text-slate">Say hello.</li>}
        {data.messages.map((m) => {
          const mine = m.sender_id === profile?.id;
          if (m.kind === "system") {
            // A payment made from this chat reads "@a sent 5 USDC to @b". Show it as a small receipt, worded for whoever is looking.
            const paid = /^@\w+ sent .+ to @\w+/.test(m.body);
            if (!paid) return <li key={m.id} className="text-center text-sm text-slate">{tidyAmounts(m.body)}</li>;
            let line = tidyAmounts(m.body);
            if (me && line.startsWith(`@${me} sent `)) line = `You sent ${line.slice(me.length + 7)}`;
            else if (me) line = line.replace(new RegExp(` to @${me}(?=$|:)`), " to you");
            return (
              <li key={m.id} className="flex justify-center">
                <p className="inline-flex max-w-[90%] items-start gap-1.5 rounded-2xl bg-mint-soft px-3 py-1.5 text-sm font-semibold text-mint-deep"><CheckCircle2 size={16} aria-hidden className="mt-0.5 shrink-0" /> <span className="break-words">{line}</span></p>
              </li>
            );
          }
          if (m.kind === "request" && m.request) {
            const q = m.request;
            const iPay = q.payer_id === profile?.id;
            return (
              <li key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                <div className="w-full max-w-[320px] rounded-3xl bg-white p-4 ring-1 ring-line">
                  <p className="flex items-center gap-1.5 text-sm text-slate"><HandCoins size={15} aria-hidden /> {mine ? "You requested" : `@${name(m.sender_id)} requested`}</p>
                  <p className="tabular mt-1 font-display text-3xl font-bold">{Number(q.amount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 7 })} <span className="text-base font-semibold text-slate">{q.asset}</span></p>
                  {q.note && <p className="mt-1 break-words text-sm text-ink">{q.note}</p>}
                  <div className="mt-3">
                    {q.status === "paid" ? (
                      <p className="inline-flex items-center gap-1.5 rounded-full bg-mint-soft px-3 py-1 text-sm font-semibold text-mint-deep"><CheckCircle2 size={15} aria-hidden /> Paid</p>
                    ) : q.status !== "open" ? (
                      <p className="inline-flex rounded-full bg-cloud px-3 py-1 text-sm font-semibold text-slate">{q.status === "declined" ? "Declined" : "Cancelled"}</p>
                    ) : iPay ? (
                      <div className="flex gap-2">
                        <button type="button" className="btn-primary flex-1" onClick={() => act(q, "pay")}>Pay</button>
                        <button type="button" className="btn-outline" onClick={() => act(q, "decline")}>Decline</button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm text-slate">Waiting for payment</span>
                        <button type="button" className="btn-ghost px-3 text-sm" onClick={() => act(q, "cancel")}>Cancel</button>
                      </div>
                    )}
                  </div>
                  <p className="mt-2 text-[11px] text-slate">{timeAgo(m.created_at)} ago</p>
                </div>
              </li>
            );
          }
          const myReaction = m.reactions?.find((r) => r.mine)?.reaction ?? null;
          return (
            <li key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
              <div className={`flex max-w-[92%] flex-col gap-1 sm:max-w-[85%] ${mine ? "items-end" : "items-start"}`}>
              <div className={`flex min-w-0 items-end gap-0.5 ${mine ? "flex-row-reverse" : ""}`}>
              <div className={`min-w-0 rounded-2xl px-3.5 py-2 ${m.kind === "proof" ? "bg-mint-soft ring-1 ring-mint" : mine ? "grad" : "bg-white ring-1 ring-line"}`}>
                {m.kind === "proof" && <p className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-mint-deep"><FileCheck2 size={15} aria-hidden /> Proof of work</p>}
                {m.body && <p className="whitespace-pre-wrap break-words">{m.kind === "proof" ? m.body.replace(/^Proof of work\n/, "") : m.body}</p>}
                {m.attachments.map((a) => (
                  <button key={a.id} onClick={() => open(a)} className={`mt-1 block text-left text-sm underline ${mine && m.kind !== "proof" ? "text-night" : "text-cobalt-deep"}`}>
                    {a.file_name} <span className="opacity-75">({Math.ceil(a.size_bytes / 1024)} KB{a.sha256 ? `, sha256 ${a.sha256.slice(0, 8)}` : ""})</span>
                  </button>
                ))}
                <p className={`mt-0.5 text-[11px] ${mine && m.kind !== "proof" ? "text-night/70" : "text-slate"}`}>{mine ? "You" : `@${name(m.sender_id)}`}, {timeAgo(m.created_at)} ago</p>
              </div>
              <ReactionPicker current={myReaction} onPick={(k) => react(m, k)} label="React to this message" size="sm" />
              </div>
              <ReactionChips reactions={m.reactions} onPick={(k) => react(m, k)} />
              </div>
            </li>
          );
        })}
        <div ref={bottom} />
      </ol>
      <ActionError error={err} onClose={() => setErr(null)} />
      <form onSubmit={send} className="sticky bottom-16 border-t border-line bg-cloud px-4 py-3 md:bottom-0 md:px-6">
        {pending.length > 0 && (
          <ul className="mb-2 flex flex-wrap gap-2">
            {pending.map((a) => <li key={a.id} className="flex items-center gap-1 rounded-full bg-white px-3 py-1 text-sm ring-1 ring-line">{a.file_name}<button type="button" aria-label={`Remove ${a.file_name}`} onClick={() => setPending(pending.filter((x) => x.id !== a.id))}><X size={14} /></button></li>)}
          </ul>
        )}
        {money && (
          <div className="mb-3 rounded-2xl bg-white p-3 ring-1 ring-line">
            <div role="group" aria-label="Pay or request" className="mb-3 grid grid-cols-2 gap-1 rounded-full bg-cloud p-1">
              {(["pay", "request"] as const).map((m) => (
                <button key={m} type="button" aria-pressed={money === m} onClick={() => setMoney(m)} className={`min-h-10 rounded-full px-3 text-sm font-semibold ${money === m ? "bg-white text-ink shadow-sm ring-1 ring-line" : "text-slate hover:text-ink"}`}>
                  {m === "pay" ? "Pay" : "Request"}
                </button>
              ))}
            </div>
            <p className="mb-2 text-sm font-semibold">{money === "pay" ? `Pay ${other ? `@${other}` : "this person"}` : `Ask ${other ? `@${other}` : "this person"} for money`}</p>
            <div className="grid gap-2 sm:grid-cols-[8rem_6.5rem_1fr]">
              <label htmlFor="req-amt" className="sr-only">Amount</label>
              <input id="req-amt" className="field tabular" inputMode="decimal" placeholder="0.00" value={reqAmount} onChange={(e) => setReqAmount(e.target.value)} />
              <label htmlFor="req-asset" className="sr-only">Currency</label>
              <select id="req-asset" className="field" value={reqAsset} onChange={(e) => setReqAsset(e.target.value as "USDC" | "XLM")}><option>USDC</option><option>XLM</option></select>
              <label htmlFor="req-note" className="sr-only">What it's for</label>
              <input id="req-note" className="field" placeholder="What's it for? (optional)" maxLength={140} value={reqNote} onChange={(e) => setReqNote(e.target.value)} />
            </div>
            <p className="hint">
              {money === "pay" ? "You'll see the details and confirm before anything is sent." : "They can pay or decline in this chat."}
              {sendFee && (money === "pay" ? ` Senda fee ${sendFee} is taken from the amount.` : ` Senda fee ${sendFee} comes off the amount when it is paid.`)}
            </p>
            <div className="mt-2 flex gap-2">
              {money === "pay"
                ? <button type="button" className="btn-primary" disabled={busy || !reqAmount.trim()} onClick={payNow}>Continue</button>
                : <button type="button" className="btn-primary" disabled={busy || !reqAmount.trim()} onClick={requestMoney}>Send request</button>}
              <button type="button" className="btn-ghost" onClick={() => setMoney(null)}>Cancel</button>
            </div>
          </div>
        )}
        <div className="flex gap-2">
          {data.conversation.kind === "dm" && data.members.length === 2 && (
            <button type="button" className="btn-outline px-3" aria-label="Pay or request money" title="Pay or request money" aria-expanded={!!money} onClick={() => setMoney((v) => (v ? null : "pay"))}><HandCoins size={18} /></button>
          )}
          <label className="btn-outline cursor-pointer px-3" aria-label="Attach files"><Paperclip size={18} /><input type="file" multiple className="sr-only" onChange={(e) => { attach(e.target.files); e.target.value = ""; }} /></label>
          <label htmlFor="msg" className="sr-only">Message</label>
          <input id="msg" className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a message" maxLength={4000} autoComplete="off" />
          <button className="btn-primary px-4" disabled={busy} aria-label="Send"><Send size={18} /></button>
        </div>
      </form>
    </div>
  );
}
