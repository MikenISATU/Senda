"use client";

import { Children, useEffect, useRef, useState, type ReactNode } from "react";

/** The order the cards are shown in on a narrow screen: the wallet (the middle card) first, then the chat, then the job. */
const ORDER = [1, 0, 2];
const EVERY_MS = 4500;
const SWIPE_PX = 40;

/**
 * The three example screens under the headline.
 *
 * Wide screens (1024 px and up): all three, fanned out, exactly as before.
 * Narrower screens: there is room for one, so they take turns. The card
 * slides to the next one every few seconds, and a swipe or a tap on a dot
 * moves it by hand.
 *
 * It never moves for someone who asked their device for less motion, while
 * the tab is in the background, while it is off screen, or while it is being
 * touched or hovered. Once a person picks a card themselves, it stops moving
 * on its own for the rest of the visit.
 *
 * `children` are the three cards in their wide-screen order: left, middle, right.
 */
export function HeroCards({ children, names }: { children: ReactNode; names: string[] }) {
  const cards = Children.toArray(children);
  const count = cards.length;
  const [step, setStep] = useState(0);
  const [auto, setAuto] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  const held = useRef(false);
  const touch = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!auto) return;
    const narrow = window.matchMedia("(max-width: 1023px)");
    const lessMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let onScreen = true;
    const seen = new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; }, { threshold: 0.4 });
    if (box.current) seen.observe(box.current);
    const timer = setInterval(() => {
      if (!narrow.matches || lessMotion.matches || document.hidden || !onScreen || held.current) return;
      setStep((s) => (s + 1) % count);
    }, EVERY_MS);
    return () => { clearInterval(timer); seen.disconnect(); };
  }, [auto, count]);

  /** The person chose a card: show it and stop moving on our own. */
  const pick = (next: number) => { setAuto(false); setStep(((next % count) + count) % count); };

  return (
    <div
      ref={box}
      className="mt-12 md:mt-16"
      onPointerEnter={(e) => { if (e.pointerType === "mouse") held.current = true; }}
      onPointerLeave={() => { held.current = false; }}
      onFocus={() => { held.current = true; }}
      onBlur={() => { held.current = false; }}
      onTouchStart={(e) => { held.current = true; touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
      onTouchEnd={(e) => {
        held.current = false;
        const from = touch.current; touch.current = null;
        if (!from) return;
        const dx = e.changedTouches[0].clientX - from.x, dy = e.changedTouches[0].clientY - from.y;
        if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 1.5) pick(step + (dx < 0 ? 1 : -1));
      }}
    >
      {/* A picture of the product: three example screens. Decorative, so hidden from screen readers. */}
      <div aria-hidden className="fan grid touch-pan-y items-center justify-items-center pb-6 text-left text-sm lg:flex lg:items-start lg:justify-center lg:pb-10">
        {cards.map((card, i) => {
          const at = ORDER.indexOf(i);
          const pos = at === step ? "active" : at === (step + count - 1) % count ? "before" : "after";
          return <div key={i} className="fan-slot" data-pos={pos}>{card}</div>;
        })}
      </div>
      {/* Narrow screens only: which card is showing, and a way to choose one (which also stops the movement). */}
      <div role="group" aria-label="Example screens" className="-mt-2 flex items-center justify-center pb-4 lg:hidden">
        {ORDER.map((card, s) => (
          <button key={card} type="button" onClick={() => pick(s)} aria-label={`Show example ${s + 1} of ${count}: ${names[card]}`} aria-current={s === step ? "true" : undefined} className="grid h-11 w-9 place-items-center rounded-full">
            <span className={`h-2 rounded-full transition-all duration-300 ${s === step ? "w-6 bg-cobalt" : "w-2 bg-slate/35"}`} />
          </button>
        ))}
      </div>
    </div>
  );
}
