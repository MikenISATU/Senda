"use client";

import { ActionError } from "@/components/ui/Dialogs";
import { ListSkeleton } from "@/components/ui/Loading";
import { Check, CheckCheck, CheckCircle2, Clock, FileCheck2, HandCoins, Paperclip, Send, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Notice, timeAgo } from "@/components/ui/bits";
import { useSession } from "@/lib/client/session";
import { supabaseLive } from "@/lib/client/supabase";
import type { PreparedIntent, PublicProfile } from "@/lib/client/types";
import { useTx } from "@/lib/client/useTx";
import { uploadFile } from "@/lib/client/upload";
import { keepUnsent, newestFromOthers, seenByOthers, typingLabel, typingNow, TYPING_SEND_EVERY_MS, TYPING_SHOWN_FOR_MS, type ChatRead } from "@/lib/chat";
import { tidyAmounts } from "@/lib/stellar/amount";
import type { ReactionCount, ReactionKey } from "@/lib/reactions";
import { applyReaction, ReactionChips, ReactionPicker } from "./Reactions";

type Att = { id: string; file_name: string; mime: string; size_bytes: number; sha256: string | null; is_evidence: boolean };
type PayReq = { id: string; requester_id: string; payer_id: string; asset: "XLM" | "USDC"; amount: string; note: string; status: "open" | "paid" | "declined" | "cancelled"; tx_hash: string | null };
// "sending" marks a message shown the moment Send is pressed, before the server has saved it. "after" is the message that was newest then.
type M = { id: string; sender_id: string | null; kind: "text" | "proof" | "system" | "request"; body: string; created_at: string; attachments: Att[]; request?: PayReq | null; reactions?: ReactionCount[]; sending?: boolean; after?: string | null };
type R = { conversation: { id: string; kind: string; job_id: string | null; jobs: { title: string; status: string } | null }; members: PublicProfile[]; reads?: ChatRead[]; messages: M[] };
type LiveChannel = { send: (m: { type: "broadcast"; event: string; payload: Record<string, unknown> }) => Promise<unknown> };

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

  // Live extras: who is typing, and telling the other person their message was seen.
  // Both ride on the chat's live channel as small signals. Nothing is stored, and no message text is in them.
  const live = useRef<LiveChannel | null>(null);
  const [typing, setTyping] = useState<Record<string, number>>({});
  const [, tick] = useState(0);
  const lastTypingSent = useRef(0);
  const toldSeen = useRef<string | null>(null);
  const pendingSeen = useRef(false);
  const signal = useCallback((event: "typing" | "read", payload: Record<string, unknown>) => {
    live.current?.send({ type: "broadcast", event, payload }).catch(() => null);
  }, []);

  const loaded = useRef(false);
  const load = useCallback(async () => {
    // A refresh while this tab is hidden must not mark the chat as read: the person has not seen it.
    const onScreen = typeof document === "undefined" || document.visibilityState === "visible";
    try {
      const r = await api<R>(`/api/conversations/${id}/messages${onScreen ? "" : "?seen=0"}`);
      // Messages still on their way stay on screen while the list is refreshed.
      setData((d) => ({ ...r, messages: keepUnsent(r.messages, d?.messages, profile?.id) })); loaded.current = true;
      // Tell the sender once per new message that it has been seen, so their check updates at once.
      const newest = onScreen ? newestFromOthers(r.messages, profile?.id) : null;
      if (newest && newest !== toldSeen.current) {
        toldSeen.current = newest;
        if (live.current) signal("read", { by: profile?.id }); else pendingSeen.current = true;
      }
    }
    // Only the first load reports a problem. Later refreshes fail quietly (the offline bar covers that) so a pop-up never repeats.
    catch (e) { if (!loaded.current) setErr((e as Error).message); }
  }, [api, id, profile?.id, signal]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [data?.messages.length]);
  // Coming back to the tab is when new messages are actually seen.
  useEffect(() => {
    const onShow = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [load]);

  useEffect(() => {
    const sb = supabaseLive(supabaseToken);
    if (sb) {
      const ch = sb.channel(`conv:${id}`)
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: `conversation_id=eq.${id}` }, () => load())
        // The other person read the chat: fetch the real read times from the server (the signal itself is not trusted).
        .on("broadcast", { event: "read" }, () => load())
        .on("broadcast", { event: "typing" }, ({ payload }) => {
          const by = typeof payload?.by === "string" ? payload.by : null;
          if (!by) return;
          setTyping((t) => { const next = { ...t }; if (payload.on === false) delete next[by]; else next[by] = Date.now(); return next; });
          setTimeout(() => tick((n) => n + 1), TYPING_SHOWN_FOR_MS + 100); // lets the indicator disappear when the signals stop
        })
        .subscribe((state) => {
          live.current = state === "SUBSCRIBED" ? (ch as unknown as LiveChannel) : null;
          if (live.current && pendingSeen.current) { pendingSeen.current = false; signal("read", { by: profile?.id }); }
        });
      return () => { live.current = null; sb.removeChannel(ch); };
    }
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [id, load, supabaseToken, profile?.id, signal]);

  // A message arriving from someone ends their "typing" at once.
  const newest = data?.messages[data.messages.length - 1];
  const newestId = newest?.id, newestBy = newest?.sender_id ?? null;
  useEffect(() => {
    if (!newestBy) return;
    setTyping((t) => { if (!(newestBy in t)) return t; const next = { ...t }; delete next[newestBy]; return next; });
  }, [newestId, newestBy]);
  // Keep the newest line in view when the typing dots appear, unless the person has scrolled up to read.
  const someoneTyping = Object.keys(typing).length > 0;
  useEffect(() => {
    if (!someoneTyping) return;
    const nearBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 240;
    if (nearBottom) bottom.current?.scrollIntoView({ block: "end" });
  }, [someoneTyping]);

  /** Called as the person types: a signal now and then while there is text, and one "stopped" when it is cleared. */
  function typed(value: string) {
    setText(value);
    if (!profile?.id || !live.current) return;
    if (!value.trim()) { if (lastTypingSent.current) { lastTypingSent.current = 0; signal("typing", { by: profile.id, on: false }); } return; }
    if (Date.now() - lastTypingSent.current > TYPING_SEND_EVERY_MS) { lastTypingSent.current = Date.now(); signal("typing", { by: profile.id, on: true }); }
  }

  // Reactions from the other person show up live. Kept on its own channel so chat itself never depends on it.
  useEffect(() => {
    const sb = supabaseLive(supabaseToken);
    if (!sb) return;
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

  // Messages are sent one after another, in the order they were written.
  const outbox = useRef<Promise<void>>(Promise.resolve());

  /**
   * The message goes on screen and the box empties the moment Send is pressed; the server is told in the background.
   * If the server says no, the message comes off the screen, the words go back in the box and the reason is shown.
   */
  function send(e: React.FormEvent) {
    e.preventDefault();
    const words = text.trim(), files = pending;
    if (!words && !files.length) return;
    const temp: M = {
      id: `sending-${crypto.randomUUID()}`, sender_id: profile?.id ?? null, kind: "text", body: words, created_at: new Date().toISOString(),
      attachments: files, sending: true, after: data?.messages.filter((m) => !m.sending).at(-1)?.id ?? null,
    };
    setData((d) => (d ? { ...d, messages: [...d.messages, temp] } : d));
    setText(""); setPending([]); setErr(null);
    if (profile?.id && lastTypingSent.current) { lastTypingSent.current = 0; signal("typing", { by: profile.id, on: false }); }
    outbox.current = outbox.current.then(async () => {
      try {
        const saved = await api<Pick<M, "id" | "sender_id" | "kind" | "body" | "created_at">>(`/api/conversations/${id}/messages`, { body: { body: words, attachmentIds: files.map((p) => p.id) } });
        // Swap the stand-in for the saved message, unless a refresh has already brought the saved one in.
        setData((d) => (d ? { ...d, messages: d.messages.some((m) => m.id === saved.id) ? d.messages.filter((m) => m.id !== temp.id) : d.messages.map((m) => (m.id === temp.id ? { ...saved, attachments: files } : m)) } : d));
        load();
      } catch (x) {
        setData((d) => (d ? { ...d, messages: d.messages.filter((m) => m.id !== temp.id) } : d));
        setText((now) => now || words);
        setPending((now) => (now.length ? now : files));
        setErr((x as Error).message);
      }
    });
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
  // Typing is shown only for other people who are really in this chat.
  const typers = typingNow(typing, Date.now()).filter((pid) => pid !== profile?.id && data.members.some((m) => m.id === pid));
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
                <p className={`mt-0.5 flex items-center gap-1 text-[11px] ${mine && m.kind !== "proof" ? "text-night/70" : "text-slate"}`}>
                  <span>{mine ? "You" : `@${name(m.sender_id)}`}{m.sending ? "" : `, ${timeAgo(m.created_at)} ago`}</span>
                  {/* One check: sent. Two checks: the other person has opened the chat since. */}
                  {mine && (m.sending
                    ? <span className="inline-flex items-center gap-1" data-sending><Clock size={12} aria-hidden className="opacity-70" /> Sending</span>
                    : seenByOthers(m.created_at, data.reads)
                    ? <span className="inline-flex items-center" title="Seen"><CheckCheck size={14} aria-hidden className={m.kind === "proof" ? "text-mint-deep" : "text-night"} /><span className="sr-only">Seen</span></span>
                    : <span className="inline-flex items-center" title="Sent"><Check size={14} aria-hidden className="opacity-70" /><span className="sr-only">Sent, not seen yet</span></span>)}
                </p>
              </div>
              {!m.sending && <ReactionPicker current={myReaction} onPick={(k) => react(m, k)} label="React to this message" size="sm" />}
              </div>
              <ReactionChips reactions={m.reactions} onPick={(k) => react(m, k)} />
              </div>
            </li>
          );
        })}
        {typers.length > 0 && (
          <li className="flex justify-start" aria-hidden>
            <p className="inline-flex items-center gap-2 rounded-2xl bg-white px-3.5 py-2.5 text-sm text-slate ring-1 ring-line">
              <span className="typing-dots"><i /><i /><i /></span>
              {typingLabel(typers.map((pid) => name(pid)))}
            </p>
          </li>
        )}
        <div ref={bottom} />
      </ol>
      <p className="sr-only" role="status">{typers.length > 0 ? typingLabel(typers.map((pid) => name(pid))) : ""}</p>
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
          <input id="msg" className="field" value={text} onChange={(e) => typed(e.target.value)} placeholder="Write a message" maxLength={4000} autoComplete="off" />
          <button className="btn-primary px-4" disabled={busy} aria-label="Send"><Send size={18} /></button>
        </div>
      </form>
    </div>
  );
}
