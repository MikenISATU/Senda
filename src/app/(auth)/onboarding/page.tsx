"use client";

import { ActionError } from "@/components/ui/Dialogs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FaucetPanel } from "@/components/app/FaucetPanel";
import { Backdrop } from "@/components/Backdrop";
import { Logo } from "@/components/Logo";
import { Notice, shortAddr } from "@/components/ui/bits";
import { Splash } from "@/components/ui/Loading";
import { useSession } from "@/lib/client/session";

const STEPS = ["Email", "Your name", "Test money", "Your feed"];
const USERNAME = /^[a-z0-9_]{3,20}$/;

/**
 * The steps between signing in and the feed: pick a username, then get test money.
 * Laid out for a wide screen (form on the left, a live preview of the profile on the
 * right) and stacked on a phone. It sits on the same moving backdrop as the landing page.
 */
export default function Onboarding() {
  const s = useSession();
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (s.status === "signed-out") router.replace("/login");
  }, [s.status, router]);

  if (s.status !== "ready") return s.error ? <main className="grid min-h-dvh place-items-center px-6"><Notice tone="danger">{s.error}</Notice></main> : <Splash label={s.status === "provisioning" ? "Setting up your wallet" : "Loading"} />;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    try {
      await s.api("/api/onboarding", { body: { username, displayName } });
      await s.refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const hasName = !!s.profile?.username;
  const current = hasName ? 3 : 2;
  const nameOk = USERNAME.test(username);
  // What the preview card shows: the saved profile once there is one, otherwise what is being typed.
  const shownUser = hasName ? s.profile!.username! : username;
  const shownName = hasName ? s.profile!.display_name ?? s.profile!.username! : displayName.trim();
  const initials = (shownName || shownUser || "?").slice(0, 2).toUpperCase();

  return (
    <div className="relative min-h-dvh">
      <Backdrop />
      <div className="relative z-10 mx-auto flex min-h-dvh w-full max-w-[1180px] flex-col px-5 md:px-8">
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-4 py-5 md:py-6">
          <div className="flex items-center gap-2 font-display text-xl font-bold"><Logo size={30} /> Senda</div>
          <ol aria-label="Sign-up steps" className="flex items-center gap-2">
            {STEPS.map((t, i) => {
              const n = i + 1;
              const done = n < current;
              const on = n === current;
              return (
                <li key={t} aria-current={on ? "step" : undefined} className={`flex items-center gap-2 whitespace-nowrap text-sm font-bold ${on ? "text-ink" : "text-slate"}`}>
                  <span aria-hidden className={`grid size-[30px] shrink-0 place-items-center rounded-full font-display text-sm ${done ? "bg-mint text-night" : on ? "bg-ink text-white" : "bg-white ring-1 ring-line"}`}>{done ? "✓" : n}</span>
                  <span className={on ? "" : "sr-only md:not-sr-only"}>{t}{done && <span className="sr-only"> (done)</span>}</span>
                  {n < STEPS.length && <span aria-hidden className="h-0.5 w-3 bg-line md:w-6" />}
                </li>
              );
            })}
          </ol>
        </header>

        <main className="grid flex-1 items-center gap-8 pb-14 lg:grid-cols-[minmax(0,520px)_1fr] lg:gap-16">
          <section className="glass glass-blur rounded-[1.75rem] p-6 md:p-9" aria-labelledby="onb-h">
            <p className="text-[13px] font-extrabold uppercase tracking-[0.1em] text-cobalt-deep">Step {current} of 4</p>
            {!hasName ? (
              <>
                <h1 id="onb-h" className="mt-2 text-[clamp(2rem,4vw,3rem)] font-bold leading-[1.04]">Pick your name</h1>
                <p className="mt-2.5 max-w-[30rem] text-[1.05rem] text-slate">People pay you by username, so there is no long address to share.</p>
                <p className="mt-5 flex items-center gap-3 rounded-[18px] bg-mint-soft px-4 py-3.5 font-bold text-mint-deep">
                  <span aria-hidden className="grid size-[22px] shrink-0 place-items-center rounded-full bg-mint text-[13px] font-extrabold text-night">✓</span>
                  <span>Your wallet is ready{s.wallet ? <span className="tabular font-semibold">: {shortAddr(s.wallet)}</span> : null}</span>
                </p>
                <form onSubmit={save} className="mt-6 space-y-5">
                  <div>
                    <label className="label" htmlFor="u">Username</label>
                    <div className="relative">
                      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-4 flex items-center font-bold text-slate">@</span>
                      <input id="u" className="field h-[52px] rounded-2xl" style={{ paddingLeft: "2.1rem" }} value={username} onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))} pattern="[a-z0-9_]{3,20}" maxLength={20} required autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder="yourname" aria-describedby="u-hint" />
                    </div>
                    <p id="u-hint" className={`hint ${username && nameOk ? "font-bold !text-mint-deep" : ""}`}>
                      {username && nameOk ? `@${username} looks good. You can't change it later.` : "3 to 20 characters: letters, numbers, underscore. You can't change it later."}
                    </p>
                  </div>
                  <div>
                    <label className="label" htmlFor="d">Display name</label>
                    <input id="d" className="field h-[52px] rounded-2xl px-4" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={50} required placeholder="How your name appears" autoComplete="name" />
                  </div>
                  <ActionError error={err} onClose={() => setErr(null)} />
                  <button className="btn-ink h-[3.4rem] w-full px-8 text-[17px] sm:w-auto" disabled={saving}>{saving ? "Saving" : "Continue"}</button>
                </form>
              </>
            ) : (
              <>
                <h1 id="onb-h" className="mt-2 text-[clamp(2rem,4vw,3rem)] font-bold leading-[1.04]">Get test money</h1>
                <p className="mt-2.5 max-w-[30rem] text-[1.05rem] text-slate">You're @{s.profile!.username}. Free test money lets you try sending, tipping and hiring. It is not real and can't be cashed out.</p>
                <div className="mt-6">
                  {s.config?.faucetEnabled ? <FaucetPanel compact /> : <Notice>Test money is switched off on this network.</Notice>}
                </div>
                <Link href="/home" className="btn-ink mt-7 h-[3.4rem] w-full px-8 text-[17px] sm:w-auto">Go to my feed</Link>
              </>
            )}
          </section>

          <aside aria-label="Preview of your profile" className="tilt grid place-items-center">
            <div className="bob w-full max-w-[380px] rounded-[1.6rem] bg-white p-6 card-lift">
              <span aria-hidden className="grad grid size-[76px] place-items-center rounded-full font-display text-[28px] font-bold">{initials}</span>
              <p className="mt-3.5 break-words font-display text-2xl font-bold">{shownName || "Your name"}</p>
              <p className="break-words font-semibold text-slate">@{shownUser || "username"}</p>
              <div className="mt-5 rounded-[18px] bg-cloud p-3.5">
                <p className="text-[13px] font-bold text-slate">How friends will pay you</p>
                <p className="mt-2 flex items-center justify-between gap-2.5">
                  <b className="min-w-0 break-words">To @{shownUser || "username"}</b>
                  <span className="tabular rounded-full bg-mint-soft px-2.5 py-0.5 text-xs font-bold text-mint-deep">$12.50</span>
                </p>
              </div>
              <p className="mt-3 text-[13px] text-slate">{hasName ? "This is how you appear to others. The amount is only an example." : "A preview that updates as you type. The amount is only an example."}</p>
            </div>
          </aside>
        </main>
      </div>
    </div>
  );
}
