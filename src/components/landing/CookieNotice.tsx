"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { type CookieChoice, OPEN_EVENT, openCookieSettings, readChoice, saveChoice } from "@/lib/client/consent";

/**
 * A small card in the bottom corner that asks once about optional visit counts.
 * It does not block the page. "Cookie settings" brings it back at any time.
 */
export function CookieNotice() {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState<CookieChoice | null>(null);
  const card = useRef<HTMLElement>(null);
  // Set when the visitor opened the card themselves, so keyboard focus can follow and go back.
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    // First visit: wait a moment so the page is seen before the card rises.
    const first = readChoice() === null ? window.setTimeout(() => setOpen(true), 700) : undefined;
    const reopen = () => {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setCurrent(readChoice());
      setOpen(true);
    };
    window.addEventListener(OPEN_EVENT, reopen);
    return () => { window.clearTimeout(first); window.removeEventListener(OPEN_EVENT, reopen); };
  }, []);

  useEffect(() => {
    if (open && opener.current) card.current?.focus();
  }, [open]);

  if (!open) return null;

  const choose = (choice: CookieChoice) => {
    saveChoice(choice);
    setOpen(false);
    opener.current?.focus();
    opener.current = null;
  };

  return (
    <section ref={card} tabIndex={-1} role="region" aria-label="Cookies" className="cookie-card fixed inset-x-3 bottom-3 z-50 rounded-[1.25rem] border border-line bg-white p-4 text-ink sm:p-5 shadow-[0_18px_48px_rgba(16,27,45,0.18)] outline-none sm:inset-x-auto sm:bottom-5 sm:left-5 sm:w-[26rem]" style={{ marginBottom: "env(safe-area-inset-bottom)" }}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-bold">Cookies</h2>
        <Link href="/privacy" className="tap inline-flex items-center px-1 text-[15px] font-bold text-cobalt-deep underline underline-offset-4 hover:text-ink">Privacy</Link>
      </div>
      <p className="mt-1 text-[15.5px] leading-relaxed text-slate">Senda keeps what it needs to sign you in and remember your settings. Anonymous visit counts are optional.</p>
      {current && <p className="mt-2 text-sm font-semibold text-mint-deep">Your choice now: {current === "all" ? "all on" : "only needed"}.</p>}
      <div className="mt-4 flex flex-wrap gap-2.5">
        <button type="button" onClick={() => choose("all")} className="btn-ink h-12 min-w-[7rem] flex-1 rounded-xl px-3 text-[15px] sm:text-base">Accept all</button>
        <button type="button" onClick={() => choose("needed")} className="btn h-12 min-w-[7rem] flex-1 rounded-xl border-[1.5px] border-ink bg-white px-3 text-[15px] text-ink hover:bg-cloud sm:text-base">Only needed</button>
      </div>
    </section>
  );
}

/** A footer button that brings the cookie card back. */
export function CookieSettingsButton({ className = "" }: { className?: string }) {
  return <button type="button" onClick={openCookieSettings} className={className}>Cookie settings</button>;
}
