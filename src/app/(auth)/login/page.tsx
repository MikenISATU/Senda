"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useLoginWithEmail, useLoginWithOAuth } from "@privy-io/react-auth";
import { isOAuthReturn, OAUTH_RETURN_WAIT_MS } from "@/lib/oauth-return";
import { Suspense, useEffect, useState } from "react";
import { Backdrop } from "@/components/Backdrop";
import { Logo } from "@/components/Logo";
import { FeatureDemo } from "@/components/landing/FeatureDemo";
import { Notice, Spinner } from "@/components/ui/bits";
import { useSession } from "@/lib/client/session";

/** Google sign-in is shown only once it has been switched on in Privy and in the site's settings. */
const GOOGLE = process.env.NEXT_PUBLIC_GOOGLE_SIGN_IN_ENABLED === "true";

/**
 * Where Google's own sign-in mark is looked for. The file is not part of this repository's code:
 * it is the official asset from Google's "Sign in with Google" branding page, saved under this name, unchanged.
 * Either an SVG or a PNG works. Until a file is there, the button shows its words only.
 */
const GOOGLE_MARK = ["/brand/google-g.svg", "/brand/google-g.png"];

/** What the page's one Google sign-in gives the button: start it, whether it is busy, and what went wrong last time. */
type Google = { start: () => void; busy: boolean; error: string | null };

/** "Continue with Google". Leaves for Google's own page and comes back signed in; Senda never sees the Google password. */
function GoogleSignIn({ google }: { google: Google }) {
  // Which of the two file names is being tried; past the last one, no mark is shown.
  const [mark, setMark] = useState(0);
  const { busy: loading, error: err } = google;
  return (
    <div className="mt-5" data-google-sign-in>
      <p className="flex items-center gap-3 text-sm text-slate" aria-hidden><span className="h-px flex-1 bg-line" />or<span className="h-px flex-1 bg-line" /></p>
      <button type="button" className="btn-outline mt-5 h-12 w-full rounded-xl text-base" disabled={loading} onClick={google.start}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {mark < GOOGLE_MARK.length && <img key={mark} src={GOOGLE_MARK[mark]} alt="" width={28} height={28} className="size-7 shrink-0 object-contain" onError={() => setMark(mark + 1)} data-google-mark />}
        {loading ? "Opening Google" : "Continue with Google"}
      </button>
      {err && <div className="mt-3"><Notice tone="danger">{err}</Notice></div>}
      <p className="hint">Joined with your email before? Keep using your email. Google opens its own account.</p>
    </div>
  );
}

function EmailSignIn({ google }: { google: Google }) {
  const { sendCode, loginWithCode, state } = useLoginWithEmail();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setErr(null);
    try { await fn(); } catch (e) { setErr((e as Error).message || "Something went wrong. Try again."); } finally { setBusy(false); }
  }

  if (step === "email") {
    return (
      <>
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); run(async () => { await sendCode({ email: email.trim() }); setStep("code"); }); }}>
        <div>
          <label className="label" htmlFor="email">Email</label>
          <input id="email" type="email" className="field h-12" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" required autoFocus />
        </div>
        {err && <Notice tone="danger">{err}</Notice>}
        <button className="btn-ink h-12 w-full rounded-xl text-base" disabled={busy || !email}>{busy ? "Sending code" : "Continue"}</button>
      </form>
      {GOOGLE && <GoogleSignIn google={google} />}
      </>
    );
  }

  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); run(() => loginWithCode({ code: code.trim() })); }}>
      <div>
        <label className="label" htmlFor="code">6-digit code</label>
        <input id="code" className="field tabular h-12 text-lg tracking-[0.4em]" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" required autoFocus />
        <p className="hint">Sent to <b className="text-ink">{email}</b>. Check spam if it's not there.</p>
      </div>
      {(err || state.status === "error") && <Notice tone="danger">{err ?? "That code didn't work. Try again."}</Notice>}
      <button className="btn-ink h-12 w-full rounded-xl text-base" disabled={busy || code.length !== 6}>{busy ? "Checking" : "Sign in"}</button>
      <div className="flex justify-between text-sm">
        <button type="button" className="tap font-semibold text-cobalt-deep" onClick={() => { setStep("email"); setCode(""); setErr(null); }}>Use a different email</button>
        <button type="button" className="tap font-semibold text-cobalt-deep" disabled={busy} onClick={() => run(() => sendCode({ email: email.trim() }))}>Resend code</button>
      </div>
    </form>
  );
}

function LoginInner() {
  const s = useSession();
  const router = useRouter();
  const next = useSearchParams().get("next");
  useEffect(() => {
    if (s.status === "ready") router.replace(s.profile?.username ? (next?.startsWith("/") ? next : "/home") : "/onboarding");
  }, [s.status, s.profile?.username, next, router]);
  // Google sign-in lives here, not inside the form, so it stays on the page while the form is hidden
  // and can finish the sign-in after the person comes back from Google.
  const [googleError, setGoogleError] = useState<string | null>(null);
  // Back from Google: the address carries the sign-in code while the sign-in is finished. Read on the very first
  // render in the browser, before anything tidies the address. (The first screen is the loading one either way.)
  const [returning, setReturning] = useState(() => typeof window !== "undefined" && isOAuthReturn(window.location.search));
  const googleFailed = () => { setReturning(false); setGoogleError("Google sign-in did not finish. Try again, or use your email."); };
  const oauth = useLoginWithOAuth({ onError: googleFailed });
  const google: Google = { start: () => { setGoogleError(null); oauth.initOAuth({ provider: "google" }).catch(googleFailed); }, busy: oauth.loading, error: googleError };
  useEffect(() => {
    if (!returning) return;
    // Signed in (or it failed): the usual screens take over. If nothing happens, the form comes back and says so.
    if (s.status !== "signed-out" && s.status !== "loading") { setReturning(false); return; }
    const t = setTimeout(googleFailed, OAUTH_RETURN_WAIT_MS);
    return () => clearTimeout(t);
  }, [returning, s.status]);
  // While Google sign-in is being finished, the empty form would look like the sign-in had not worked.
  const finishing = s.status === "signed-out" && returning;

  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (s.status !== "loading") { setSlow(false); return; }
    const t = setTimeout(() => setSlow(true), 10000);
    return () => clearTimeout(t);
  }, [s.status]);

  return (
    <main className="grid min-h-dvh lg:grid-cols-2">
      <aside className="relative flex flex-col overflow-x-clip bg-ink px-6 py-8 text-white md:px-12 lg:py-10">
        <Link href="/" className="flex items-center gap-2 self-start font-display text-xl font-bold"><span className="inline-flex rounded-[7px] ring-1 ring-white/30"><Logo /></span> Senda</Link>
        <div className="mt-10 lg:my-auto lg:max-w-[480px]">
          <h1 className="font-display text-4xl font-bold leading-[1.02] tracking-tight md:text-5xl">Send money. Share moments.</h1>
          <p className="mt-4 text-lg text-white/75">Pay friends by username, tip creators and hire safely.</p>
          <div className="mt-10 hidden lg:block"><FeatureDemo tone="dark" /></div>
        </div>
        <p className="mt-8 hidden text-sm text-white/55 lg:block">Free preview with test money. Nothing real moves yet.</p>
      </aside>

      {/* The form side carries the moving background from the main site; the dark side stays as it is. */}
      <section className="relative flex flex-col overflow-hidden bg-cloud px-6 py-8 md:px-12 lg:py-10">
        <Backdrop contained />
        <Link href="/" className="tap relative z-10 inline-flex items-center gap-1 self-start text-slate hover:text-ink">
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 6l-6 6 6 6" /></svg>
          Back
        </Link>
        <div className="glass glass-blur relative z-10 mx-auto my-auto w-full max-w-[460px] rounded-[1.75rem] p-6 md:p-9" data-login-card>
          <h2 className="text-4xl font-semibold">Welcome to Senda</h2>
          <p className="mt-2 text-slate">Sign in or create your account with your email{GOOGLE ? " or Google" : ""}. One step for both.</p>
          <div className="mt-8">
            {s.status === "signed-out" && !finishing && <EmailSignIn google={google} />}
            {finishing && <div data-google-finishing><Spinner label="Signing you in with Google" /></div>}
            {(s.status === "loading" || s.status === "provisioning" || s.status === "ready") && <Spinner label={s.status === "provisioning" ? "Setting up your account" : "Loading"} />}
            {s.status === "loading" && slow && (
              <div className="mt-4"><Notice tone="warn">Sign-in is taking longer than usual. Refresh the page. If it keeps happening, the site's address may not be allowed in the sign-in settings yet.</Notice></div>
            )}
            {s.status === "error" && (
              <div data-login-error>
                <Notice tone="danger">{s.error}</Notice>
                {/* The person is signed in but the account set-up stopped. Both ways out are offered, so nobody is left stuck here. */}
                <div className="mt-4 flex flex-wrap gap-2">
                  <button type="button" className="btn-ink h-11 rounded-xl px-5" onClick={s.retry}>Try again</button>
                  <button type="button" className="btn-outline h-11 rounded-xl px-5" onClick={() => { s.logout().catch(() => null); }}>Use a different email</button>
                </div>
              </div>
            )}
          </div>
          <p className="mt-8 text-sm text-slate">Your account and wallet are made for you. Only you can approve a payment.</p>
        </div>
      </section>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginInner />
    </Suspense>
  );
}
