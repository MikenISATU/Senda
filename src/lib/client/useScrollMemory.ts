"use client";

import { useLayoutEffect, useRef } from "react";
import { goesToTop, keepTrying, restoreTo, type Place } from "@/lib/scroll-memory";

/** Where each list was left, by list. Kept for as long as the app stays open in this tab. */
const places = new Map<string, Place>();

/**
 * Remembers how far a list was scrolled and puts the page back there when the person comes back to
 * it: with Back after opening a post, or by tapping Home from another page. The browser does part
 * of this by itself for Back, but not reliably on phones and never for a tap on Home.
 *
 * `key` names the list (page plus what it shows). `ready` is true once the list's items are on screen:
 * nothing is restored or remembered before that, because an empty page has nowhere to scroll to.
 */
export function useScrollMemory(key: string, ready: boolean) {
  const done = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (!ready || done.current === key) return;
    done.current = key;
    const want = restoreTo(places.get(key), Date.now(), !!window.location.hash);
    if (want === null) return;
    let tries = 0;
    let held = 0;
    let stopped = false;
    // The person's own scrolling always wins.
    const stop = () => { stopped = true; };
    const inputs = ["wheel", "touchstart", "keydown", "mousedown"] as const;
    for (const e of inputs) window.addEventListener(e, stop, { passive: true, once: true });
    const step = () => {
      if (stopped) return;
      if (Math.abs(window.scrollY - want) > 2) { window.scrollTo(0, want); held = 0; } else held += 1;
      if (keepTrying(window.scrollY, want, ++tries, held)) requestAnimationFrame(step);
      else for (const e of inputs) window.removeEventListener(e, stop);
    };
    step();
    return () => { stopped = true; for (const e of inputs) window.removeEventListener(e, stop); };
  }, [key, ready]);

  // A layout effect, so the listener is gone before the next page scrolls itself to the top.
  useLayoutEffect(() => {
    if (!ready) return;
    const save = () => { places.set(key, { y: window.scrollY, at: Date.now() }); };
    window.addEventListener("scroll", save, { passive: true });
    return () => window.removeEventListener("scroll", save);
  }, [key, ready]);
}

/** For menu links: a tap on the page you are already on goes smoothly to its top. */
export function onMenuTap(here: string, href: string) {
  if (!goesToTop(here, href)) return;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: 0, behavior: calm ? "auto" : "smooth" });
}
