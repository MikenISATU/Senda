"use client";

import { useState } from "react";

/** Copies the article's address. Falls back to showing it for manual copying where the clipboard is not allowed. */
export function CopyLink({ url }: { url: string }) {
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setState("copied");
      setTimeout(() => setState("idle"), 1800);
    } catch {
      setState("manual");
    }
  }
  if (state === "manual") return <input readOnly value={url} aria-label="Article address" onFocus={(e) => e.currentTarget.select()} autoFocus className="field h-11 w-56 rounded-full text-sm" />;
  return (
    <button type="button" onClick={copy} className="tap inline-flex items-center rounded-full bg-white px-4 text-sm font-bold text-ink ring-1 ring-inset ring-line transition-colors hover:ring-cobalt">
      {state === "copied" ? "Copied" : "Copy link"}
      <span role="status" className="sr-only">{state === "copied" ? "Link copied" : ""}</span>
    </button>
  );
}
