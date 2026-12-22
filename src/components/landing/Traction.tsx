"use client";

import { useEffect, useRef, useState } from "react";
import { Logo } from "@/components/Logo";
import { formatCount as fmt, type TractionCounts, tractionLines } from "@/lib/traction";

const FEE_CONTRACT_URL = "https://stellar.expert/explorer/testnet/contract/CAYT5ITMELZZRGSI3VXCLZYM4XUYLCVRGBIWNJN4POQFJXBCUMA4PG3J";

// Example posts for the phone. They are a picture of the feed, not real people.
const POSTS = [
  { who: "Maria Santos", at: "@maria", init: "MS", face: "#4169F5", text: "New print is up. Thank you all!", art: "#DDF7F0", a1: "#24CBA8", a2: "#4169F5", chip: "12 tips", chipTone: "bg-[#DDF7F0] text-[#0B7A63]", act: "Tip" },
  { who: "Kofi Mensah", at: "@kofi", init: "KM", face: "#0B7A63", text: "Logo pack for small shops.", art: "#E7EDFF", a1: "#4169F5", a2: "#101B2D", chip: "Premium post", chipTone: "bg-[#E7EDFF] text-[#2D4FD6]", act: "Buy for 3 USDC" },
  { who: "Amara N.", at: "@amara_ng", init: "AN", face: "#101B2D", text: "Part 2 of 3 approved. Smooth.", art: "#FFF4DB", a1: "#8A5A00", a2: "#24CBA8", chip: "Job paid · 40 USDC", chipTone: "bg-[#DDF7F0] text-[#0B7A63]", act: "Tip" },
  { who: "Leo Tan", at: "@leo", init: "LT", face: "#2D4FD6", text: "Thanks @maria for lunch.", art: "#DDF7F0", a1: "#4169F5", a2: "#24CBA8", chip: "Sent 5 USDC", chipTone: "bg-[#E7EDFF] text-[#2D4FD6]", act: "Tip" },
];

const TAB_ICONS = [
  "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3",
  "M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-6.4A8 8 0 1 1 21 12z",
  "M20 7H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2zM16 14h.01M2 11h20",
];

/**
 * "N users. N payments. N tips. N jobs paid." with a phone showing the feed.
 * The numbers are real counts passed in from the server. They count up when the
 * section comes into view, and the lines light up in turn. With reduced motion
 * everything is shown still, at its final value.
 */
export function Traction({ counts }: { counts: TractionCounts }) {
  const lines = tractionLines(counts);
  // The longest line decides the letter size, so the four lines fill the space beside the phone on any screen.
  const longest = Math.max(...lines.map((l) => `${fmt(l.value)} ${l.word}`.length));
  const root = useRef<HTMLElement>(null);
  // 1 = the final numbers. Until the section is seen the page already holds them, for search and no-script readers.
  const [progress, setProgress] = useState(1);
  const [lit, setLit] = useState<number | null>(null);
  const [alerts, setAlerts] = useState(3);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let raf = 0;
    let cycle = 0;
    let bell = 0;
    let started = false;

    const stop = () => { cancelAnimationFrame(raf); clearInterval(cycle); clearInterval(bell); };
    const rest = () => { stop(); setProgress(1); setLit(null); setAlerts(3); };
    const play = () => {
      stop();
      const t0 = performance.now();
      const step = (now: number) => {
        const p = Math.min(1, (now - t0) / 1600);
        setProgress(1 - Math.pow(1 - p, 3));
        if (p < 1) raf = requestAnimationFrame(step);
      };
      setProgress(0);
      raf = requestAnimationFrame(step);
      setLit(0);
      cycle = window.setInterval(() => setLit((i) => ((i ?? 0) + 1) % 4), 1700);
      setAlerts(1);
      bell = window.setInterval(() => setAlerts((n) => (n >= 9 ? 1 : n + 1)), 2300);
    };

    const seen = new IntersectionObserver(([entry]) => {
      if (still.matches) return;
      if (entry.isIntersecting && !started) { started = true; play(); }
      // Out of view: stop the timers. Back in view: the lights and the bell carry on.
      if (!entry.isIntersecting && started) { clearInterval(cycle); clearInterval(bell); cycle = 0; bell = 0; }
      if (entry.isIntersecting && started && !cycle) {
        cycle = window.setInterval(() => setLit((i) => ((i ?? 0) + 1) % 4), 1700);
        bell = window.setInterval(() => setAlerts((n) => (n >= 9 ? 1 : n + 1)), 2300);
      }
    }, { threshold: 0.25 });
    seen.observe(el);

    const onMotion = () => { if (still.matches) rest(); else if (started) play(); };
    still.addEventListener("change", onMotion);
    return () => { stop(); seen.disconnect(); still.removeEventListener("change", onMotion); };
  }, []);

  return (
    <section ref={root} id="numbers" aria-labelledby="numbers-h" className="scroll-mt-20 overflow-hidden bg-ink text-white">
      <div className="mx-auto flex w-full max-w-[1760px] flex-col items-center gap-12 px-5 py-16 md:px-8 md:py-24 lg:flex-row lg:gap-10 2xl:px-12">
        <div className="traction-text w-full min-w-0 lg:flex-1">
          <h2 id="numbers-h" className="sr-only">Senda so far</h2>
          <ul className="traction-lines font-display font-bold leading-[1.05] tracking-[-0.04em]" style={{ "--chars": longest } as React.CSSProperties}>
            {lines.map((line, i) => {
              const on = lit === null || lit === i;
              return (
                <li key={line.key} className={`traction-line whitespace-nowrap ${on ? "text-white" : "text-[#5F6F8F]"}`}>
                  <span className="sr-only">{fmt(line.value)} {line.word}</span>
                  <span aria-hidden>
                    <span className={`traction-line tabular ${on ? line.tone : "text-[#5F6F8F]"}`}>{fmt(Math.round(line.value * progress))}</span> {line.word}
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2">
            <a href={FEE_CONTRACT_URL} target="_blank" rel="noopener noreferrer" aria-label="See them on Stellar (opens in a new tab)" className="tap inline-flex items-center gap-2 text-lg font-bold text-[#9DB2FF] hover:text-white">
              See them on Stellar
              <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M7 17 17 7M8 7h9v9" /></svg>
            </a>
            <p className="text-[15px] text-[#C9D3E8]">On the test network, with free test money.</p>
          </div>
        </div>

        {/* A picture of the app. It is decoration, so it is hidden from screen readers and holds nothing to tab to. */}
        <div aria-hidden className="traction-stage flex w-full justify-center lg:w-auto lg:flex-none lg:px-10 xl:px-16">
          <div className="traction-phone relative h-[530px] w-[260px] flex-none rounded-[42px] border-[1.5px] border-[#3A4C76] bg-night p-[9px] sm:h-[612px] sm:w-[300px] sm:rounded-[46px] sm:p-[10px]">
            <div className="relative size-full overflow-hidden rounded-[33px] bg-[#F5F7FC] text-[#101B2D] sm:rounded-[36px]">
              <div className="absolute inset-x-0 top-0 z-[2] flex h-[62px] items-center justify-between border-b border-[#DCE3F2] bg-white px-4 pt-[18px]">
                <span className="flex items-center gap-1.5 font-display text-[17px] font-bold"><Logo size={20} /> Senda</span>
                <span className="relative">
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="#5B6B85" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
                  <span key={alerts} className="traction-badge absolute -right-2 -top-2 grid h-[17px] min-w-[17px] place-items-center rounded-full bg-[#B42318] px-1 text-[10.5px] font-bold leading-none text-white">{alerts}</span>
                </span>
              </div>
              <span className="absolute left-1/2 top-[8px] z-[3] size-[9px] -translate-x-1/2 rounded-full bg-night" />
              <div className="traction-roll flex flex-col gap-2.5 px-2.5 pb-[70px] pt-[72px]">
                {POSTS.map((p) => (
                  <div key={p.at} className="flex flex-col gap-2 rounded-2xl border border-[#DCE3F2] bg-white p-3">
                    <div className="flex items-center gap-2">
                      <span className="grid size-8 flex-none place-items-center rounded-full font-display text-xs font-bold text-white" style={{ background: p.face }}>{p.init}</span>
                      <span className="min-w-0 leading-tight">
                        <span className="block text-[13.5px] font-bold">{p.who}</span>
                        <span className="block text-xs text-[#5B6B85]">{p.at}</span>
                      </span>
                    </div>
                    <span className="text-[13.5px] leading-snug">{p.text}</span>
                    <span className="relative block h-24 overflow-hidden rounded-xl" style={{ background: p.art }}>
                      <span className="absolute -bottom-6 left-4 size-[86px] rotate-[18deg] rounded-3xl" style={{ background: p.a1 }} />
                      <span className="absolute right-6 top-4 size-[46px] rounded-full" style={{ background: p.a2 }} />
                    </span>
                    <span className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold ${p.chipTone}`}>{p.chip}</span>
                      <span className="whitespace-nowrap rounded-full bg-[#4169F5] px-3 py-1.5 text-xs font-bold text-white">{p.act}</span>
                    </span>
                  </div>
                ))}
              </div>
              <div className="absolute inset-x-0 bottom-0 z-[2] flex h-[58px] items-center justify-around border-t border-[#DCE3F2] bg-white">
                {TAB_ICONS.map((d, i) => (
                  <svg key={d} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={i === 0 ? "#2D4FD6" : "#5B6B85"} strokeWidth={i === 0 ? 2.2 : 2} strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
