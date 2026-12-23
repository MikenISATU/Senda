"use client";

import { Heart, SmilePlus } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { DEFAULT_REACTION, emojiOf, labelOf, REACTIONS, type ReactionCount, type ReactionKey } from "@/lib/reactions";

type Place = { left: number; top: number } | null;

/** Where the row of options goes: just above the button (below if there is no room), always fully on screen. */
function usePlacement(open: boolean, box: React.RefObject<HTMLElement | null>, pop: React.RefObject<HTMLElement | null>): Place {
  const [at, setAt] = useState<Place>(null);
  useLayoutEffect(() => {
    if (!open || !box.current || !pop.current) { setAt(null); return; }
    const b = box.current.getBoundingClientRect();
    // Layout size, not the on-screen box: the row is still scaling in when this runs.
    const p = { width: pop.current.offsetWidth, height: pop.current.offsetHeight };
    const left = Math.max(8, Math.min(b.left + b.width / 2 - p.width / 2, window.innerWidth - p.width - 8));
    const above = b.top - p.height - 6;
    setAt({ left, top: above >= 8 ? above : b.bottom + 6 });
  }, [open, box, pop]);
  return at;
}

/** Closes the row on Escape, on a tap outside, and when the page scrolls or changes size. */
function useDismiss(open: boolean, box: React.RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) close(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", esc);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", esc); window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close); };
    // "close" only sets state, so it is safe to leave out.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, box]);
}

/** The row of reactions to choose from. */
function Options({ id, popRef, at, current, onPick }: { id: string; popRef: React.RefObject<HTMLSpanElement | null>; at: Place; current: string | null | undefined; onPick: (key: ReactionKey) => void }) {
  return (
    <span ref={popRef} id={id} role="group" aria-label="Choose a reaction" style={{ left: at?.left ?? 0, top: at?.top ?? 0, visibility: at ? "visible" : "hidden" }} className="reaction-pop fixed z-50 flex gap-0.5 rounded-full bg-white p-1 shadow-xl ring-1 ring-line">
      {REACTIONS.map((r) => {
        const on = current === r.key;
        return (
          <button key={r.key} type="button" aria-label={on ? `Remove ${r.label}` : r.label} aria-pressed={on} title={r.label} onClick={() => onPick(r.key)}
            className={`grid size-11 place-items-center rounded-full text-[22px] leading-none transition-transform hover:scale-125 focus-visible:scale-125 ${on ? "bg-cobalt-soft ring-1 ring-cobalt" : ""}`}>
            <span aria-hidden>{r.emoji}</span>
          </button>
        );
      })}
    </span>
  );
}

/**
 * The small face button that opens the row of reactions (used on chat messages).
 * Works with a tap, a click or the keyboard. Closes on Escape or a tap outside.
 */
export function ReactionPicker({ current, onPick, label = "React", size = "md" }: { current: string | null | undefined; onPick: (key: ReactionKey) => void; label?: string; size?: "sm" | "md" }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLSpanElement>(null);
  const id = useId();
  const at = usePlacement(open, box, pop);
  useDismiss(open, box, () => setOpen(false));

  return (
    <span ref={box} className="relative inline-flex">
      <button type="button" aria-label={label} aria-haspopup="true" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center justify-center rounded-full text-slate transition-colors hover:bg-cobalt-soft hover:text-ink ${size === "sm" ? "size-9" : "size-11"} ${open ? "bg-cobalt-soft text-ink" : ""}`}>
        <SmilePlus size={size === "sm" ? 17 : 20} aria-hidden />
      </button>
      {open && <Options id={id} popRef={pop} at={at} current={current} onPick={(k) => { setOpen(false); onPick(k); }} />}
    </span>
  );
}

/** How long a finger must stay down, or a mouse must rest on the button, before the options show. */
export const HOLD_MS = 450;
/** How long the options stay after the mouse leaves, so it can travel from the button to the row. */
const LEAVE_MS = 350;

/**
 * The one reaction button on a post.
 * A tap or click gives the usual reaction, or takes yours back.
 * Holding it down (touch), resting the mouse on it, or pressing the up arrow shows the other reactions.
 */
export function ReactionButton({ current, count, others, onTap, onPick }: { current: ReactionKey | null; count: number; others: ReactionKey[]; onTap: () => void; onPick: (key: ReactionKey) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false); // a hold just opened the options, so the click that follows the release is not a tap
  const from = useRef<{ x: number; y: number } | null>(null);
  const byKey = useRef(false);
  const id = useId();
  const at = usePlacement(open, box, pop);
  useDismiss(open, box, () => setOpen(false));

  const clear = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  useEffect(() => clear, []);
  // Opened from the keyboard: move to the first option so the arrow and Tab keys carry on from there.
  useEffect(() => { if (open && at && byKey.current) { byKey.current = false; pop.current?.querySelector("button")?.focus(); } }, [open, at]);

  const touch = (e: React.PointerEvent) => e.pointerType !== "mouse";
  function down(e: React.PointerEvent) {
    if (!touch(e)) return;
    held.current = false;
    from.current = { x: e.clientX, y: e.clientY };
    clear();
    timer.current = setTimeout(() => { held.current = true; setOpen(true); }, HOLD_MS);
  }
  // A finger that moves is scrolling, not holding.
  function move(e: React.PointerEvent) { if (touch(e) && from.current && Math.hypot(e.clientX - from.current.x, e.clientY - from.current.y) > 10) clear(); }
  function up(e: React.PointerEvent) { if (touch(e)) clear(); }
  function enter(e: React.PointerEvent) { if (touch(e)) return; clear(); if (!open) timer.current = setTimeout(() => setOpen(true), HOLD_MS); }
  function leave(e: React.PointerEvent) { if (touch(e)) return; clear(); if (open) timer.current = setTimeout(() => setOpen(false), LEAVE_MS); }
  function click() {
    if (held.current) { held.current = false; return; }
    clear(); setOpen(false); onTap();
  }
  function key(e: React.KeyboardEvent) {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); byKey.current = true; setOpen(true); }
  }
  function pick(k: ReactionKey) { clear(); setOpen(false); button.current?.focus(); onPick(k); }

  return (
    <span ref={box} className="relative inline-flex" onPointerEnter={enter} onPointerLeave={leave}>
      <button ref={button} type="button" data-reaction-button aria-pressed={!!current} aria-haspopup="true" aria-expanded={open} aria-controls={open ? id : undefined} aria-describedby={`${id}-how`}
        aria-label={current ? `Remove your reaction (${labelOf(current)}). ${count} reactions` : `Like. ${count} reactions`}
        onClick={click} onKeyDown={key} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onContextMenu={(e) => e.preventDefault()}
        className={`tap inline-flex touch-manipulation select-none items-center gap-1.5 rounded-full px-2.5 [-webkit-touch-callout:none] hover:text-ink ${current ? "text-ink" : ""} ${open ? "bg-cobalt-soft text-ink" : ""}`}>
        {current && current !== DEFAULT_REACTION
          ? <span aria-hidden className="grid size-[21px] place-items-center text-[19px] leading-none">{emojiOf(current)}</span>
          : <Heart size={21} className={current ? "text-danger" : ""} fill={current ? "currentColor" : "none"} aria-hidden />}
        {others.length > 0 && <span aria-hidden className="flex -space-x-1 text-[15px] leading-none">{others.map((r) => <span key={r}>{emojiOf(r)}</span>)}</span>}
        <span className="tabular text-sm">{count}</span>
      </button>
      <span id={`${id}-how`} className="sr-only">Hold, or press the up arrow, for more reactions.</span>
      {open && <Options id={id} popRef={pop} at={at} current={current} onPick={pick} />}
    </span>
  );
}

/** The counts under a chat message. Tap one to add or take back that same reaction. */
export function ReactionChips({ reactions, onPick, className = "" }: { reactions: ReactionCount[] | undefined; onPick: (key: ReactionKey) => void; className?: string }) {
  if (!reactions?.length) return null;
  return (
    <span className={`flex flex-wrap gap-1 ${className}`}>
      {reactions.map((r) => (
        <button key={r.reaction} type="button" aria-pressed={r.mine} aria-label={`${labelOf(r.reaction)}, ${r.count}. ${r.mine ? "Tap to remove yours" : "Tap to add yours"}`} onClick={() => onPick(r.reaction)}
          className={`tabular inline-flex min-h-8 items-center gap-1 rounded-full px-2.5 text-sm font-semibold ring-1 transition-colors ${r.mine ? "bg-cobalt-soft text-ink ring-cobalt" : "bg-white text-slate ring-line hover:ring-cobalt"}`}>
          <span aria-hidden className="text-base leading-none">{emojiOf(r.reaction)}</span>{r.count}
        </button>
      ))}
    </span>
  );
}

/** Applies one tap to a list of counts, so the screen can update before the server answers. */
export function applyReaction(list: ReactionCount[] | undefined, tapped: ReactionKey): ReactionCount[] {
  const mine = (list ?? []).find((r) => r.mine)?.reaction ?? null;
  const next = mine === tapped ? null : tapped;
  const out = (list ?? []).map((r) => (r.reaction === mine ? { ...r, count: r.count - 1, mine: false } : { ...r }));
  if (next) {
    const hit = out.find((r) => r.reaction === next);
    if (hit) { hit.count += 1; hit.mine = true; } else out.push({ reaction: next, count: 1, mine: true });
  }
  return out.filter((r) => r.count > 0).sort((a, b) => b.count - a.count);
}
