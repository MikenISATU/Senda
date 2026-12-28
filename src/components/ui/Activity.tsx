"use client";

import { Bell, Check, ExternalLink, X } from "lucide-react";
import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

type State = "busy" | "done" | "failed" | "note";
type Item = { id: number; label: string; state: State; link?: { href: string; label: string } | null; href?: string };
export type ActivityHandle = {
  /** Change the words while it is still going, for example "Uploading photo 2 of 3". */
  update: (label: string) => void;
  /** Finished: shown with a tick for a few seconds, then it goes away by itself. */
  done: (label: string, link?: { href: string; label: string } | null) => void;
  /** Did not work: stays until the person closes it. */
  fail: (label: string) => void;
  /** Take it away without a result, because the result is shown somewhere else. */
  remove: () => void;
};
type Api = {
  start: (label: string) => ActivityHandle;
  /** Something new that just came in, such as a notification. Tapping it opens `href`. It leaves by itself. */
  note: (label: string, href: string) => void;
};

const Ctx = createContext<Api | null>(null);
/** How long a finished line stays before it leaves by itself. */
export const ACTIVITY_DONE_MS = 5000;
/** A notice stays a little longer, because nobody was waiting for it. */
export const ACTIVITY_NOTE_MS = 7000;
/** At most this many lines at once, so they never pile up over the page. The oldest finished ones go first. */
const MAX_LINES = 3;
const trim = (list: Item[]) => {
  let out = list;
  while (out.length > MAX_LINES) {
    const spare = out.find((x) => x.state === "note" || x.state === "done");
    if (!spare) break;
    out = out.filter((x) => x !== spare);
  }
  return out;
};

/**
 * Things that are on their way while the person carries on: a post being uploaded, a tip being sent.
 * Each one is a small line at the bottom of the screen. Nothing covers the page, so it can be
 * scrolled and used the whole time. A line that fails stays until it is closed, so it is not missed.
 */
export function ActivityProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const next = useRef(1);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const drop = useCallback((id: number) => {
    const t = timers.current.get(id);
    if (t) { clearTimeout(t); timers.current.delete(id); }
    setItems((list) => list.filter((x) => x.id !== id));
  }, []);
  useEffect(() => { const all = timers.current; return () => { for (const t of all.values()) clearTimeout(t); }; }, []);

  const start = useCallback<Api["start"]>((label) => {
    const id = next.current++;
    setItems((list) => trim([...list, { id, label, state: "busy" }]));
    const set = (patch: Partial<Item>) => setItems((list) => list.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    return {
      update: (l) => set({ label: l }),
      done: (l, link) => { set({ label: l, state: "done", link: link ?? null }); timers.current.set(id, setTimeout(() => drop(id), ACTIVITY_DONE_MS)); },
      fail: (l) => set({ label: l, state: "failed", link: null }),
      remove: () => drop(id),
    };
  }, [drop]);

  const note = useCallback<Api["note"]>((label, href) => {
    const id = next.current++;
    setItems((list) => trim([...list, { id, label, state: "note", href }]));
    timers.current.set(id, setTimeout(() => drop(id), ACTIVITY_NOTE_MS));
  }, [drop]);

  const value = useMemo(() => ({ start, note }), [start, note]);
  return (
    <Ctx.Provider value={value}>
      {children}
      {/* Above the phone's bottom bar; the strip itself lets taps and scrolling through. */}
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(6.25rem+env(safe-area-inset-bottom))] z-40 flex flex-col items-center gap-2 px-4 md:bottom-6" data-activity>
        {items.map((it) => (
          <div key={it.id} role={it.state === "failed" ? "alert" : "status"} data-activity-item={it.state}
            className={`senda-activity pointer-events-auto flex max-w-full items-center gap-2.5 rounded-full py-2 pl-4 text-sm font-semibold text-white shadow-xl ring-1 ring-white/15 ${it.state === "failed" ? "bg-[#B42318] pr-2" : it.state === "busy" ? "bg-night pr-4" : "bg-night pr-2"}`}>
            {it.state === "busy" && <span aria-hidden className="size-4 shrink-0 animate-spin rounded-full border-2 border-white/30 border-t-white motion-reduce:animate-none" />}
            {it.state === "done" && <Check size={16} aria-hidden className="shrink-0 text-mint" />}
            {it.state === "note" && <Bell size={16} aria-hidden className="shrink-0 text-mint" />}
            {it.state === "note" && it.href
              ? <Link href={it.href} onClick={() => drop(it.id)} className="line-clamp-2 min-w-0 break-words underline-offset-2 hover:underline">{it.label}</Link>
              : <span className="min-w-0 break-words">{it.label}</span>}
            {it.link && <a href={it.link.href} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 underline underline-offset-2">{it.link.label} <ExternalLink size={13} aria-hidden /></a>}
            {it.state !== "busy" && (
              <button type="button" aria-label="Close" onClick={() => drop(it.id)} className="inline-flex size-8 shrink-0 items-center justify-center rounded-full hover:bg-white/15"><X size={16} aria-hidden /></button>
            )}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

const QUIET: ActivityHandle = { update: () => {}, done: () => {}, fail: () => {}, remove: () => {} };
const NONE: Api = { start: () => QUIET, note: () => {} };
/** Outside the provider (a test, a page with no shell) the work still runs; there is just no line for it. */
export function useActivity(): Api {
  return useContext(Ctx) ?? NONE;
}
