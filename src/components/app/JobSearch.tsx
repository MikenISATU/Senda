"use client";

import { Search, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import useSWR from "swr";
import { Amount } from "@/components/ui/bits";
import { useSession } from "@/lib/client/session";
import { searchJobs, type SearchableJob } from "@/lib/job-search";

type J = SearchableJob & { budget: string; agreed_amount: string | null; asset: string };

/**
 * Find an open job. Shown in place of the people search while on the Jobs pages.
 * Type a title, role, category, skill or who posted it; matches list underneath as you type.
 * Enter opens the first match, the arrow keys move, "/" jumps to the box.
 */
export function JobSearch({ autoFocus = false, onNavigate }: { autoFocus?: boolean; onNavigate?: () => void }) {
  const { api } = useSession();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  // The same list the Jobs page loads, so nothing is fetched twice.
  const jobs = useSWR("/api/jobs?scope=open", (u: string) => api<J[]>(u));
  const typed = q.trim();
  const items = searchJobs(jobs.data ?? [], typed).slice(0, typed ? 8 : 5);

  useEffect(() => setActive(0), [typed]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable))) {
        e.preventDefault(); input.current?.focus();
      }
    };
    const onDoc = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDoc);
    return () => { window.removeEventListener("keydown", onKey); document.removeEventListener("mousedown", onDoc); };
  }, []);

  const done = () => { setOpen(false); setQ(""); onNavigate?.(); };

  return (
    <div ref={box} className="relative w-full" data-job-search>
      <label className="sr-only" htmlFor={`${listId}-in`}>Search jobs</label>
      <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate"><Search size={18} aria-hidden /></span>
      <input
        ref={input} id={`${listId}-in`} type="text" inputMode="search" enterKeyHint="search" autoComplete="off" autoCapitalize="none" spellCheck={false} autoFocus={autoFocus}
        className="field h-12 rounded-2xl" style={{ paddingLeft: "2.75rem", paddingRight: "2.75rem" }} placeholder="Search jobs"
        role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === "Enter" && items[active]) { e.preventDefault(); const id = items[active].id; done(); router.push(`/jobs/${id}`); }
          else if (e.key === "Escape") { setOpen(false); (e.target as HTMLInputElement).blur(); onNavigate?.(); }
        }}
      />
      {q && <button type="button" aria-label="Clear search" onClick={() => { setQ(""); input.current?.focus(); }} className="absolute right-2 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-full text-slate hover:text-ink"><X size={16} /></button>}
      {open && (
        <div id={listId} className="absolute inset-x-0 top-full z-40 mt-2 max-h-[70dvh] overflow-auto rounded-3xl bg-white p-2 shadow-2xl ring-1 ring-line">
          <p className="px-3 pb-1 pt-2 text-xs font-bold uppercase tracking-wider text-slate">{typed ? "Open jobs" : "Latest open jobs"}</p>
          {items.length > 0 ? (
            <ul role="listbox" aria-label="Jobs">
              {items.map((j, i) => (
                <li key={j.id} role="option" aria-selected={i === active}>
                  <Link href={`/jobs/${j.id}`} onClick={done} onMouseEnter={() => setActive(i)} className={`flex items-center gap-3 rounded-2xl px-3 py-2.5 ${i === active ? "bg-cloud" : ""}`}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold leading-tight">{j.title}</span>
                      <span className="block truncate text-sm text-slate">{j.client?.username ? `@${j.client.username}` : ""}{j.role ? `${j.client?.username ? " · " : ""}${j.role}` : ""}</span>
                    </span>
                    <span className="shrink-0 text-sm font-semibold"><Amount value={j.agreed_amount ?? j.budget} asset={j.asset} /></span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-3 py-3 text-sm text-slate">{!jobs.data ? "Loading jobs..." : typed ? `No open job found for "${typed}". Try a title, a skill or a category.` : "No open jobs right now."}</p>
          )}
        </div>
      )}
    </div>
  );
}
