"use client";

import { SmilePlus } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { emojiOf, labelOf, REACTIONS, type ReactionCount, type ReactionKey } from "@/lib/reactions";

/**
 * The small face button that opens the row of reactions.
 * Works with a tap, a click or the keyboard. Closes on Escape or a tap outside.
 */
export function ReactionPicker({ current, onPick, label = "React", size = "md" }: { current: string | null | undefined; onPick: (key: ReactionKey) => void; label?: string; size?: "sm" | "md" }) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLSpanElement>(null);
  const id = useId();

  // Place the row just above the button (below if there is no room), always fully on screen.
  useLayoutEffect(() => {
    if (!open || !box.current || !pop.current) { setAt(null); return; }
    const b = box.current.getBoundingClientRect();
    // Layout size, not the on-screen box: the row is still scaling in when this runs.
    const p = { width: pop.current.offsetWidth, height: pop.current.offsetHeight };
    const left = Math.max(8, Math.min(b.left + b.width / 2 - p.width / 2, window.innerWidth - p.width - 8));
    const above = b.top - p.height - 6;
    setAt({ left, top: above >= 8 ? above : b.bottom + 6 });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    const away = () => setOpen(false);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", esc);
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", away);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", esc); window.removeEventListener("scroll", away, true); window.removeEventListener("resize", away); };
  }, [open]);

  return (
    <span ref={box} className="relative inline-flex">
      <button type="button" aria-label={label} aria-haspopup="true" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center justify-center rounded-full text-slate transition-colors hover:bg-cobalt-soft hover:text-ink ${size === "sm" ? "size-9" : "size-11"} ${open ? "bg-cobalt-soft text-ink" : ""}`}>
        <SmilePlus size={size === "sm" ? 17 : 20} aria-hidden />
      </button>
      {open && (
        <span ref={pop} id={id} role="group" aria-label="Choose a reaction" style={{ left: at?.left ?? 0, top: at?.top ?? 0, visibility: at ? "visible" : "hidden" }} className="reaction-pop fixed z-50 flex gap-0.5 rounded-full bg-white p-1 shadow-xl ring-1 ring-line">
          {REACTIONS.map((r) => {
            const on = current === r.key;
            return (
              <button key={r.key} type="button" aria-label={on ? `Remove ${r.label}` : r.label} aria-pressed={on} title={r.label} onClick={() => { setOpen(false); onPick(r.key); }}
                className={`grid size-10 place-items-center rounded-full text-[22px] leading-none transition-transform hover:scale-125 focus-visible:scale-125 sm:size-11 ${on ? "bg-cobalt-soft ring-1 ring-cobalt" : ""}`}>
                <span aria-hidden>{r.emoji}</span>
              </button>
            );
          })}
        </span>
      )}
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
