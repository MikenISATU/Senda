"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** With more cards than this, the row moves on by itself and starts again after the last one. */
export const LOOP_ABOVE = 3;
const EVERY_MS = 5000;

/**
 * A row of news cards that moves sideways: two cards across on a wide screen, one on a phone.
 *
 * With more than three cards it moves on by itself every few seconds and loops back to the start.
 * It waits while the mouse is over it, while something in it has the keyboard, while a finger is on it,
 * and while it is off screen; and it stops for good once the person chooses a card themselves.
 * People who asked their device for less motion get a still row. The dots, a swipe, a trackpad
 * and the arrow keys all move it by hand.
 */
export function NewsScroller({ label, count, children }: { label: string; count: number; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLUListElement>(null);
  const held = useRef(false);
  const swipe = useRef<number | null>(null);
  const [auto, setAuto] = useState(true);
  const [stops, setStops] = useState(1);
  const [at, setAt] = useState(0);
  const loops = count > LOOP_ABOVE;

  /** How far one card is from the next. */
  const stepOf = (t: HTMLElement) => {
    const card = t.querySelector<HTMLElement>(":scope > li");
    const gap = parseFloat(getComputedStyle(t).columnGap) || 0;
    return card ? card.getBoundingClientRect().width + gap : t.clientWidth;
  };

  const go = useCallback((stop: number) => {
    const t = track.current;
    if (!t) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    t.scrollTo({ left: Math.min(stop * stepOf(t), t.scrollWidth - t.clientWidth), behavior: calm ? "auto" : "smooth" });
  }, []);

  // Keep the dots in step with the row: how many places it can stop at, and which one it is on.
  useEffect(() => {
    const t = track.current;
    if (!t) return;
    const measure = () => {
      const step = stepOf(t);
      const far = t.scrollWidth - t.clientWidth;
      const n = far <= 4 || step <= 0 ? 1 : Math.round(far / step) + 1;
      setStops(n);
      setAt(far <= 4 ? 0 : t.scrollLeft >= far - 4 ? n - 1 : Math.min(n - 1, Math.round(t.scrollLeft / step)));
    };
    measure();
    t.addEventListener("scroll", measure, { passive: true });
    const watch = new ResizeObserver(measure);
    watch.observe(t);
    return () => { t.removeEventListener("scroll", measure); watch.disconnect(); };
  }, []);

  // Move on by itself, and start again after the last card.
  useEffect(() => {
    if (!loops || !auto) return;
    const lessMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let onScreen = false;
    const seen = new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; }, { threshold: 0.35 });
    if (box.current) seen.observe(box.current);
    const timer = setInterval(() => {
      const t = track.current;
      if (!t || lessMotion.matches || document.hidden || !onScreen || held.current) return;
      const far = t.scrollWidth - t.clientWidth;
      if (far <= 4) return;
      go(t.scrollLeft >= far - 4 ? 0 : Math.round(t.scrollLeft / stepOf(t)) + 1);
    }, EVERY_MS);
    return () => { clearInterval(timer); seen.disconnect(); };
  }, [loops, auto, go]);

  /** The person chose for themselves: show it and stop moving on our own. */
  const pick = (stop: number) => { setAuto(false); go(stop); };

  return (
    <div
      ref={box} className="mt-7 md:mt-9" data-news data-loops={loops && auto ? "yes" : "no"}
      onPointerEnter={(e) => { if (e.pointerType === "mouse") held.current = true; }}
      onPointerLeave={() => { held.current = false; }}
      onFocus={() => { held.current = true; }}
      onBlur={() => { held.current = false; }}
      onTouchStart={(e) => { held.current = true; swipe.current = e.touches[0].clientX; }}
      onTouchEnd={(e) => {
        held.current = false;
        const from = swipe.current; swipe.current = null;
        // A sideways swipe is the person choosing a card, so the row stops moving on its own.
        if (from !== null && Math.abs(e.changedTouches[0].clientX - from) > 30) setAuto(false);
      }}
      onKeyDown={(e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") setAuto(false); }}
    >
      {/* Focusable so the keyboard's arrow keys can move it. On a phone it runs to the screen's edge, so the next card peeks in. */}
      <ul ref={track} tabIndex={0} aria-label={label} className="news-track no-scrollbar -mx-5 flex snap-x snap-mandatory gap-4 overflow-x-auto scroll-px-5 px-5 pb-5 pt-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cobalt md:-mx-2 md:gap-5 md:scroll-px-2 md:px-2 md:pb-6">
        {children}
      </ul>
      {stops > 1 && (
        <div role="group" aria-label="Choose a news card" className="flex items-center justify-center">
          {Array.from({ length: stops }, (_, i) => (
            <button key={i} type="button" onClick={() => pick(i)} aria-label={`Show news ${i + 1} of ${stops}`} aria-current={i === at ? "true" : undefined} className="grid h-11 w-9 place-items-center rounded-full">
              <span className={`h-2 rounded-full transition-all duration-300 ${i === at ? "w-6 bg-cobalt" : "w-2 bg-slate/35"}`} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
