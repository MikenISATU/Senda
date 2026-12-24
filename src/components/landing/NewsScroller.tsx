"use client";

import { ArrowLeft, ArrowRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/**
 * A row of news cards that moves sideways: two cards across on a wide screen, one on a phone.
 * The arrow buttons move one card at a time; a finger swipe, a trackpad and the arrow keys work too.
 * Each button switches off when there is nothing further that way.
 */
export function NewsScroller({ label, children }: { label: string; children: React.ReactNode }) {
  const track = useRef<HTMLUListElement>(null);
  const [edge, setEdge] = useState({ start: true, end: false });

  useEffect(() => {
    const t = track.current;
    if (!t) return;
    const measure = () => setEdge({ start: t.scrollLeft <= 4, end: t.scrollLeft + t.clientWidth >= t.scrollWidth - 4 });
    measure();
    t.addEventListener("scroll", measure, { passive: true });
    const watch = new ResizeObserver(measure);
    watch.observe(t);
    return () => { t.removeEventListener("scroll", measure); watch.disconnect(); };
  }, []);

  function move(direction: 1 | -1) {
    const t = track.current;
    if (!t) return;
    const card = t.querySelector<HTMLElement>(":scope > li");
    const gap = parseFloat(getComputedStyle(t).columnGap) || 0;
    const step = card ? card.getBoundingClientRect().width + gap : t.clientWidth;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    t.scrollBy({ left: direction * step, behavior: calm ? "auto" : "smooth" });
  }

  const arrow = "grid size-12 place-items-center rounded-full bg-white text-ink ring-1 ring-line transition-colors hover:ring-cobalt disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:ring-line";
  return (
    <div className="mt-8" data-news>
      <div className="flex justify-end gap-2">
        <button type="button" aria-label="Previous news" onClick={() => move(-1)} disabled={edge.start} className={arrow}><ArrowLeft size={20} aria-hidden /></button>
        <button type="button" aria-label="More news" onClick={() => move(1)} disabled={edge.end} className={arrow}><ArrowRight size={20} aria-hidden /></button>
      </div>
      {/* Focusable so the keyboard's arrow keys can move it. */}
      <ul ref={track} tabIndex={0} aria-label={label} className="news-track no-scrollbar -mx-2 mt-4 flex snap-x snap-mandatory gap-5 overflow-x-auto scroll-px-2 px-2 pb-6 pt-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cobalt">
        {children}
      </ul>
    </div>
  );
}
