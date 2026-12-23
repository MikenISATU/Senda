"use client";

import { useEffect } from "react";

// Where the browser's Back or Forward button last took the reader. Set before the page they return to is shown.
let returnedTo: string | null = null;
let shown = 0;
if (typeof window !== "undefined") window.addEventListener("popstate", () => { returnedTo = window.location.pathname; });

/**
 * Makes an article open at its top when someone arrives by a link.
 * Two cases are left to the browser, which puts the reader back where they were:
 * coming back with the Back or Forward button, and reloading the page.
 * A link to a part of the page (an address ending in #something) is also left alone.
 */
export function OpenAtTop({ slug }: { slug: string }) {
  useEffect(() => {
    const first = shown++ === 0;
    const returned = returnedTo === window.location.pathname;
    returnedTo = null;
    const load = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    // The first article shown since the page loaded, at the address that was loaded: the browser opened it itself
    // and has already put the reader in the right place (the top, or where they were before a reload).
    if (first && load && new URL(load.name).pathname === window.location.pathname) return;
    if (!returned && !window.location.hash) window.scrollTo(0, 0);
  }, [slug]);
  return null;
}
