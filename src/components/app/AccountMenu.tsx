"use client";

import { Check, LogOut, MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/ui/bits";
import { useSession } from "@/lib/client/session";

/**
 * The account chip and the small menu it opens: who is signed in, and "Log out".
 *
 *  - place="side": the chip at the foot of the side bar on wide screens. The menu opens above it.
 *  - place="top": the chip at the top of the screen on phones and small tablets. The menu opens under it.
 *
 * Between the two, logging out is one tap away on every screen size.
 */
export function AccountMenu({ place, defaultOpen = false }: { place: "side" | "top"; defaultOpen?: boolean }) {
  const { profile, logout } = useSession();
  const [open, setOpen] = useState(defaultOpen);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const chip = useRef<HTMLButtonElement>(null);

  // Closes on Escape and on a tap anywhere outside the menu.
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); chip.current?.focus(); } };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", esc); };
  }, [open]);

  if (!profile?.username) return null;
  const username = profile.username;
  const name = profile.display_name ?? `@${username}`;

  async function signOut() {
    setBusy(true);
    setFailed(false);
    try {
      await logout();
      location.href = "/";
    } catch {
      // Still signed in (most often no connection). Say so instead of looking logged out.
      setBusy(false);
      setFailed(true);
    }
  }

  return (
    <div ref={box} className={`relative ${place === "side" ? "mt-auto" : "min-w-0"}`} data-account-menu={place}>
      {place === "side" ? (
        <button ref={chip} type="button" aria-haspopup="menu" aria-expanded={open} aria-label={`Account menu for @${username}`} onClick={() => setOpen(!open)}
          className="flex w-full items-center gap-3 rounded-2xl bg-white p-3 text-left ring-1 ring-line transition-colors hover:ring-cobalt">
          <span className="ring-grad"><span className="block rounded-full bg-white p-0.5"><Avatar src={profile.avatar_url} name={username} size={36} /></span></span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">{name}</span>
            <span className="block truncate text-sm text-slate">@{username}</span>
          </span>
          <MoreHorizontal size={18} aria-hidden className="shrink-0 text-slate" />
        </button>
      ) : (
        <button ref={chip} type="button" aria-haspopup="menu" aria-expanded={open} aria-label={`Account menu for @${username}`} onClick={() => setOpen(!open)}
          className="flex max-w-full items-center gap-2 rounded-2xl text-left">
          <span className="ring-grad"><span className="block rounded-full bg-cloud p-0.5"><Avatar src={profile.avatar_url} name={username} size={36} /></span></span>
          {/* On the narrowest phones there is no room for the name beside the three header buttons; the menu shows it. */}
          <span className="min-w-0 max-[359px]:hidden">
            <span className="block truncate text-xs text-slate">Welcome back</span>
            <span className="block truncate font-display text-xl font-bold leading-tight">{name}</span>
          </span>
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-white text-slate ring-1 ring-line"><MoreHorizontal size={16} aria-hidden /></span>
        </button>
      )}

      {open && (
        <div role="menu" aria-label="Account"
          className={`absolute z-40 rounded-2xl bg-white p-2 shadow-2xl ring-1 ring-line ${place === "side" ? "bottom-full left-0 mb-2 w-72" : "left-0 top-full mt-2 w-72 max-w-[calc(100vw-2rem)]"}`}>
          <Link role="menuitem" href={`/u/${username}`} onClick={() => setOpen(false)} className="flex items-center gap-3 rounded-xl p-2 hover:bg-cloud">
            <Avatar src={profile.avatar_url} name={username} size={40} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{name}</span>
              <span className="block truncate text-sm text-slate">@{username}</span>
            </span>
            <Check size={18} aria-hidden className="shrink-0 text-mint-deep" />
            <span className="sr-only">Signed in. Open your profile.</span>
          </Link>
          <div className="my-1 h-px bg-line" aria-hidden />
          <button role="menuitem" type="button" disabled={busy} onClick={signOut}
            className="flex min-h-11 w-full items-center gap-3 rounded-xl p-2 text-left text-[15px] font-semibold hover:bg-cloud disabled:opacity-60">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-cloud"><LogOut size={18} aria-hidden /></span>
            <span className="min-w-0 truncate">{busy ? "Logging out" : `Log out @${username}`}</span>
          </button>
          {failed && <p role="alert" className="px-2 pb-1 pt-2 text-sm text-danger">Could not log out. Check your connection and try again.</p>}
        </div>
      )}
    </div>
  );
}
