import type { Metadata } from "next";
import Link from "next/link";
import { Backdrop } from "@/components/Backdrop";
import { CookieNotice, CookieSettingsButton } from "@/components/landing/CookieNotice";
import { Logo } from "@/components/Logo";
import { CONTACT_EMAIL, EMAIL_COMPOSE_URL } from "@/lib/site";

const DESCRIPTION = "What Senda keeps, what is public, what it never has, and the choices you have. Short and in plain words.";

export const metadata: Metadata = {
  title: "Privacy",
  description: DESCRIPTION,
  alternates: { canonical: "/privacy" },
  openGraph: { type: "website", url: "/privacy", title: "Privacy | Senda", description: DESCRIPTION },
};

const WRAP = "mx-auto w-full max-w-[1760px] px-5 md:px-8 2xl:px-12";
const COLUMN = "mx-auto w-full max-w-[46rem]";
const UPDATED = "2026-12-22";

type Part = { id: string; title: string; points: string[]; after?: React.ReactNode };

const PARTS: Part[] = [
  {
    id: "keep",
    title: "What we keep",
    points: [
      "Your email, to sign you in.",
      "The username, name, bio and photo you add.",
      "Your wallet address.",
      "Posts, comments, messages and files you share.",
      "A record of your payments, tips and jobs on Senda.",
    ],
  },
  {
    id: "public",
    title: "What is public",
    points: [
      "Your profile, your posts and the wallet address linked to your username.",
      "Payments on Stellar. Anyone can see them, and they cannot be deleted.",
      "Chats are shown only to the people in them. They are stored on our servers and are not end-to-end encrypted.",
    ],
  },
  {
    id: "never",
    title: "What we never have",
    points: [
      "Your wallet key. Only you can approve a payment.",
      "Advertising trackers. We do not sell your data.",
    ],
  },
  {
    id: "cookies",
    title: "Cookies and your browser",
    points: [
      "Needed: your sign-in, and your choices for theme, hidden balance, currency and cookies.",
      "Optional: anonymous visit counts. They use no cookies and do not identify you. They are on unless you choose \"Only needed\".",
    ],
    after: <p>You can change this any time: <CookieSettingsButton className="tap inline-flex items-center font-bold text-cobalt-deep underline underline-offset-4 hover:text-ink" />.</p>,
  },
  {
    id: "helpers",
    title: "Who helps us run Senda",
    points: [
      "Privy: sign-in and your wallet.",
      "Supabase: the database and your uploaded files.",
      "Vercel: hosting and visit counts.",
      "Stellar, Reflector and Trustless Work: payments, prices and job escrow.",
    ],
  },
  {
    id: "choices",
    title: "Your choices",
    points: [
      "Edit your profile any time in Settings.",
      "Ask us to delete your account and what we store about you. Records already on Stellar stay there.",
    ],
    after: (
      <p>
        Write to{" "}
        <a href={EMAIL_COMPOSE_URL} target="_blank" rel="noopener noreferrer" aria-label={`Email ${CONTACT_EMAIL} (opens Gmail in a new tab)`} className="tap inline-flex items-center break-all font-bold text-cobalt-deep underline underline-offset-4 hover:text-ink">{CONTACT_EMAIL}</a>.
      </p>
    ),
  },
];

export default function PrivacyPage() {
  return (
    <div className="relative min-h-dvh bg-cloud text-ink">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">Skip to content</a>
      <Backdrop />
      <div className="relative z-10">
        <header className="sticky top-0 z-40 pt-3">
          <div className={WRAP}>
            <div className="glass glass-blur flex h-[3.75rem] items-center justify-between gap-3 rounded-[1.4rem] pl-4 pr-2 md:pl-5">
              <Link href="/" className="flex items-center gap-2 font-display text-xl font-bold"><Logo size={28} /> Senda</Link>
              <Link href="/login" className="btn-ink">Open Senda</Link>
            </div>
          </div>
        </header>

        <main id="main" className={`${WRAP} pb-16 pt-8 md:pt-12`}>
          <div className={COLUMN}>
            <Link href="/" className="tap inline-flex items-center gap-2 font-bold text-slate hover:text-ink"><span aria-hidden>←</span> Back to Senda</Link>
            <h1 className="mt-4 text-[clamp(2.4rem,6vw,3.6rem)] font-bold leading-[1.04] tracking-[-0.03em]">Privacy</h1>
            <p className="mt-4 text-[clamp(1.05rem,1.6vw,1.2rem)] text-slate">
              The short version: we keep what Senda needs to work, we show no ads, and we never see your wallet key.{" "}
              <span className="whitespace-nowrap">Last updated <time dateTime={UPDATED}>22 December 2026</time>.</span>
            </p>

            <div className="mt-8 grid gap-4 md:gap-5">
              {PARTS.map((part) => (
                <section key={part.id} aria-labelledby={`privacy-${part.id}`} className="rounded-[1.25rem] border border-line bg-white p-5 sm:p-7">
                  <h2 id={`privacy-${part.id}`} className="text-[1.4rem] font-bold md:text-2xl">{part.title}</h2>
                  <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[1.02rem] leading-relaxed md:text-[1.06rem]">
                    {part.points.map((point) => <li key={point}>{point}</li>)}
                  </ul>
                  {part.after && <div className="mt-3 text-[1.02rem] leading-relaxed md:text-[1.06rem]">{part.after}</div>}
                </section>
              ))}
            </div>

            <p className="mt-6 text-[15px] text-slate">Senda runs on the Stellar test network. Balances are free test money with no real value.</p>
          </div>
        </main>

        <footer className="border-t border-line bg-cloud/70">
          <div className={`${WRAP} flex flex-col gap-3 py-7 text-sm text-slate sm:flex-row sm:items-center sm:justify-between`}>
            <p className="flex items-center gap-2"><Logo size={20} /> © {new Date().getFullYear()} Senda. Built on Stellar. Testnet preview.</p>
            <CookieSettingsButton className="tap inline-flex items-center self-start font-semibold text-ink underline underline-offset-4 hover:text-cobalt-deep sm:self-auto" />
          </div>
        </footer>
      </div>
      <CookieNotice />
    </div>
  );
}
