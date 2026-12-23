"use client";

import { useEffect, useRef } from "react";

/**
 * A text box that grows as you type, so long text is never read through a small window.
 * It starts five lines tall and stops growing at about two thirds of the screen,
 * after which it scrolls.
 */
export function AutoGrowTextarea({ className = "", value, rows = 5, ...rest }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    // scrollHeight leaves out the border, so add it back or a scrollbar appears one line early.
    const border = el.offsetHeight - el.clientHeight;
    el.style.height = `${el.scrollHeight + border}px`;
  }, [value]);
  return <textarea ref={ref} rows={rows} value={value} className={`resize-none overflow-y-auto max-h-[66dvh] ${className}`} {...rest} />;
}
