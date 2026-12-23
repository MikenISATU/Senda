"use client";

import { Menu, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/**
 * The menu for phones and tablets: a button in the header that opens the same links the wide header shows.
 * It closes when a link is chosen, on Escape, on a tap outside, and when the screen becomes wide enough for the full header.
 */
export function MenuButton({ links }: { links: readonly (readonly [string, string])[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    const onDown = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const wide = window.matchMedia("(min-width: 1024px)");
    const onWide = () => { if (wide.matches) setOpen(false); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    wide.addEventListener("change", onWide);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onDown); wide.removeEventListener("change", onWide); };
  }, [open]);

  return (
    <div ref={box} className="lg:hidden">
      <button ref={button} type="button" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} aria-controls="site-menu" onClick={() => setOpen(!open)} className="icon-btn rounded-full">
        {open ? <X size={20} aria-hidden /> : <Menu size={20} aria-hidden />}
      </button>
      <div id="site-menu" className={`absolute inset-x-0 top-[calc(100%+0.5rem)] origin-top rounded-[1.4rem] bg-white p-2 card-lift transition-[opacity,transform,visibility] duration-200 ${open ? "visible translate-y-0 opacity-100" : "pointer-events-none invisible -translate-y-2 opacity-0"}`}>
        <nav aria-label="Menu">
          <ul>
            {links.map(([label, href]) => (
              <li key={href}>
                <a href={href} onClick={() => setOpen(false)} className="flex min-h-12 items-center rounded-2xl px-4 text-[1.05rem] font-semibold text-ink hover:bg-cloud">{label}</a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </div>
  );
}
