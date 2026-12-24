import type { Metadata } from "next";
import { Mail } from "lucide-react";
import Link from "next/link";
import { siFacebook, siX } from "simple-icons";
import { Backdrop } from "@/components/Backdrop";
import { Logo } from "@/components/Logo";
import { AboutScene } from "@/components/landing/AboutScene";
import { CookieNotice, CookieSettingsButton } from "@/components/landing/CookieNotice";
import { HeroCards } from "@/components/landing/HeroCards";
import { LatestFeature } from "@/components/landing/LatestFeature";
import { OUTSIDE_NEWS } from "@/content/news";
import { MenuButton } from "@/components/landing/MenuButton";
import { Partners } from "@/components/landing/Partners";
import { Traction } from "@/components/landing/Traction";
import { VideoShowcase } from "@/components/landing/VideoShowcase";
import { latestArticle } from "@/content/blog";
import { getTraction } from "@/lib/server/stats";
import { CONTACT_EMAIL, EMAIL_COMPOSE_URL, FACEBOOK_URL, GITHUB_URL, SITE_DESCRIPTION, SITE_NAME, SITE_URL, X_URL } from "@/lib/site";

export const metadata: Metadata = { alternates: { canonical: "/" } };

// The page is rebuilt at most every ten minutes, so the numbers in "Senda so far" stay current.
export const revalidate = 600;

const WRAP = "mx-auto w-full max-w-[1760px] px-5 md:px-8 2xl:px-12";

/** The strip that loops across the very top of the page. */
const TICKER = ["Free preview with test money", "Nothing real moves yet", "Built on Stellar", "Live on the test network", "Try it and tell us what you think"];

/** The header links, in the order the sections appear. Blog is listed only while there is an article to show. */
const NAV: (readonly [string, string])[] = [
  ["About", "#about"], ["How it works", "#how"], ["Roadmap", "#roadmap"], ["Team", "#team"],
  ...(latestArticle ? [["Blog", "#latest"] as const] : []),
  ["Partners", "#partners"], ["Questions", "#faq"],
];

const FEATURES = [
  { title: "Send and request", body: "Pay @maria, or ask her to pay you right in chat. It lands in seconds.", tag: "$12.50 sent", tone: "bg-cobalt-soft text-cobalt-deep" },
  { title: "Tip and sell", body: "Support posts you love. Sell your own at your price.", tag: "+$1.95 tip", tone: "bg-mint-soft text-mint-deep" },
  { title: "Hire safely", body: "Your payment waits until you approve the work. Then it goes straight to them.", tag: "Held until done", tone: "bg-cobalt-soft text-cobalt-deep" },
  { title: "Save", body: "Optional savings that can grow. Coming after our safety review.", tag: "Coming later", tone: "bg-mint-soft text-mint-deep" },
];

const STEPS = [
  ["Sign up with your email", "No passwords or long codes to keep."],
  ["Pick a username", "Friends pay @you, nothing else to share."],
  ["Send, request, tip and hire", "You see every amount before you approve."],
];

const ROADMAP = [
  { when: "Done", title: "Build", body: "Wallet, feed, tips, paid posts and safe job payments." },
  { when: "New", title: "Prices and milestones", body: "Live market prices from Reflector, and jobs paid part by part through Trustless Work." },
  { when: "Now", title: "Testnet", body: "Open preview with free test money. Try it and tell us what you think." },
  { when: "Next", title: "Review and launch", body: "Independent safety and legal checks, then real payments step by step." },
  { when: "Later", title: "Mobile app", body: "Senda in your pocket, on iPhone and Android." },
  { when: "Later", title: "Bidding", body: "Let buyers bid on your posts instead of paying a set price." },
  { when: "Later", title: "Savings with APR", body: "Optional savings on your USDC with a yearly rate (APR) shown up front. Opens after our safety review. Rates will change and there is some risk." },
];

// Each person's title, shown as separate tags. "art" picks the colour of their card (see globals.css).
const TEAM = [
  { name: "Miles Kenneth Napilan", roles: ["Founder", "Developer"], initials: "MN", art: "team-art-cobalt" },
  { name: "Alicia Amor Cerrudo", roles: ["Co-founder", "Quality Analyst"], initials: "AC", art: "team-art-mint" },
  { name: "RyanChris Ariego", roles: ["UX Project Manager"], initials: "RA", art: "team-art-ink" },
];

// Logo shapes come from the simple-icons package, which tracks each brand's published mark. They are shown in Senda's own colours.
const SOCIALS = [
  { label: "Senda on X", href: X_URL, icon: siX },
  { label: "Senda on Facebook", href: FACEBOOK_URL, icon: siFacebook },
];

// Tells search engines who runs the site, which logo to show and which social accounts are ours.
const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "Organization", "@id": `${SITE_URL}/#organization`, name: SITE_NAME, url: `${SITE_URL}/`, logo: `${SITE_URL}/logo.png`, description: SITE_DESCRIPTION, sameAs: [X_URL, FACEBOOK_URL, GITHUB_URL] },
    { "@type": "WebSite", "@id": `${SITE_URL}/#website`, url: `${SITE_URL}/`, name: SITE_NAME, alternateName: ["Senda Stellar", "sendastellar.online"], inLanguage: "en", publisher: { "@id": `${SITE_URL}/#organization` } },
  ],
};

const FAQ = [
  { q: "Do I need to know crypto?", a: "No. Sign up with your email and your account is set up for you. Nothing to install, no secret words to write down." },
  { q: "Can I ask someone to pay me?", a: "Yes. In any chat, tap the request button, enter the amount and what it's for. They get a card with a Pay button, and it turns into Paid the moment the money arrives." },
  { q: "Is this real money?", a: "Not yet. The preview uses free test money, so you can try everything without risk." },
  { q: "What does it cost?", a: "Sending or requesting money costs 0.5%, so $20 costs 10 cents. Tips, sales and jobs are 2.5%. Every fee is shown before you pay." },
  { q: "How is a job payment kept safe?", a: "The money is locked away when the job starts and only released when you approve, or refunded if the deadline passes. Senda can't take it." },
  { q: "Does my balance grow on its own?", a: "No. Save is coming later, after our safety review. When it launches it will be optional, rates will change, and there will be some risk." },
];

const CARD = "rounded-[1.6rem] bg-white card-lift";
const EYEBROW = "text-[13px] font-extrabold uppercase tracking-[0.1em] text-cobalt-deep";

function Ticker({ hidden }: { hidden?: boolean }) {
  return (
    <ul className="flex shrink-0 items-center" aria-hidden={hidden || undefined}>
      {[...TICKER, ...TICKER].map((t, i) => (
        <li key={i} className="flex shrink-0 items-center gap-2.5 px-6 text-[13px] font-semibold">
          <span aria-hidden className="size-1.5 rounded-full bg-mint" />{t}
        </li>
      ))}
    </ul>
  );
}

export default async function Landing() {
  // Real counts, or null when they cannot be read. With null the section is left out.
  const traction = await getTraction();
  return (
    <div className="relative bg-cloud text-ink">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA).replace(/</g, "\\u003c") }} />
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">Skip to content</a>
      <Backdrop />

      <div className="relative z-10">
        <div role="note" aria-label="About this preview" className="ticker overflow-hidden bg-ink py-2 text-white">
          <div className="ticker-track flex w-max">
            <Ticker />
            <Ticker hidden />
          </div>
        </div>

        <header className="sticky top-0 z-40 pt-3">
          <div className={WRAP}>
            <div className="glass glass-blur relative flex h-[3.75rem] items-center justify-between gap-3 rounded-[1.4rem] pl-4 pr-2 md:pl-5">
              <Link href="/" className="flex shrink-0 items-center gap-2 font-display text-xl font-bold"><Logo size={28} /> Senda</Link>
              <nav aria-label="Primary" className="hidden items-center lg:flex">
                {NAV.map(([t, h]) => (
                  <a key={h} href={h} className="tap inline-flex items-center rounded-full px-3 font-medium text-slate hover:text-ink">{t}</a>
                ))}
              </nav>
              {/* Phones and tablets get the links behind a menu button, beside the main button. */}
              <div className="flex items-center gap-2">
                {/* On the narrowest phones the button reads "Open", so it fits on one line beside the menu button. Screen readers still hear "Open Senda". */}
                <Link href="/login" className="btn-ink whitespace-nowrap"><span>Open<span className="max-[359px]:sr-only"> Senda</span></span></Link>
                <MenuButton links={NAV} />
              </div>
            </div>
          </div>
        </header>

        <main id="main">
          <section className={`${WRAP} overflow-x-clip pt-14 text-center md:pt-20`}>
            <h1 className="font-display text-[clamp(2.9rem,8vw,6.2rem)] font-bold leading-[0.96] tracking-[-0.04em]">
              <span className="block">Send money.</span>
              <span className="block bg-gradient-to-r from-cobalt to-[#0E9C7F] bg-clip-text pb-[0.08em] text-transparent">Share moments.</span>
            </h1>
            {/* One line on desktop screens; wraps as before on tablets and phones. */}
            <p className="mx-auto mt-5 max-w-[34rem] text-[clamp(1.1rem,2vw,1.3rem)] text-slate lg:max-w-none lg:whitespace-nowrap">Pay friends by username, tip creators and hire people safely. One simple app.</p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Link href="/login" className="btn-ink h-[3.4rem] px-8 text-[17px]">Open Senda</Link>
              <a href="#how" className="btn-outline h-[3.4rem] px-7 text-[17px]">How it works</a>
            </div>

            {/* Three example screens. Fanned out on a wide screen; on a phone or tablet they take turns, one at a time. */}
            <HeroCards names={["a chat payment", "the wallet", "a job paid by milestone"]}>
              <div className={`${CARD} fan-l bob w-full shrink-0 p-[18px] [animation-delay:-2s] lg:mt-12 lg:w-[300px]`}>
                <p className="font-bold text-slate">Chat with @maria</p>
                <p className="mt-3"><span className="inline-block max-w-[85%] rounded-[18px] bg-cloud px-3.5 py-2 ring-1 ring-line">Lunch was great! Can you send my half?</span></p>
                <p className="mt-2 text-right"><span className="grad inline-block rounded-[18px] px-3.5 py-2 font-semibold">Sent you $12.50</span></p>
                <p className="mt-2"><span className="inline-block rounded-[18px] bg-cloud px-3.5 py-2 ring-1 ring-line">Got it. Salamat!</span></p>
              </div>
              <div className={`${CARD} fan-c bob relative z-10 w-full shrink-0 p-[18px] lg:max-w-[330px]`}>
                <p className="flex items-center justify-between"><span className="font-bold text-slate">Total balance</span><span className="rounded-full bg-mint-soft px-2.5 py-0.5 text-xs font-bold text-mint-deep">Live price</span></p>
                <p className="tabular mt-1.5 font-display text-[38px] font-bold leading-tight tracking-tight">$152.40</p>
                <p className="mt-3.5 flex justify-between border-t border-line py-2.5"><span>To @maria</span><b className="tabular">$12.50</b></p>
                <p className="flex justify-between border-t border-line py-2.5"><span>Fee</span><b className="tabular">$0.06</b></p>
                <p className="flex items-center gap-2 border-t border-line py-2.5 font-bold text-mint-deep"><span className="size-2 rounded-full bg-mint" />Arrived in 5 seconds</p>
                <p className="grad mt-1.5 flex h-11 items-center justify-center rounded-full font-bold">Send</p>
              </div>
              <div className={`${CARD} fan-r bob w-full shrink-0 p-[18px] [animation-delay:-3.5s] lg:mt-12 lg:w-[300px]`}>
                <p className="flex items-center justify-between"><b>Logo for a bakery</b><span className="rounded-full bg-cobalt-soft px-2.5 py-0.5 text-xs font-bold text-cobalt-deep">Job</span></p>
                {[["Sketches", "$50", true], ["Final logo", "$200", true], ["Brand guide", "$50", false]].map(([t, a, done], i) => (
                  <p key={String(t)} className={`flex items-center gap-2.5 border-t border-line py-2.5 ${i === 0 ? "mt-3" : ""}`}>
                    <span className={`grid size-[22px] shrink-0 place-items-center rounded-full text-[13px] font-extrabold ${done ? "bg-mint text-night" : "bg-line text-slate"}`}>{done ? "✓" : i + 1}</span>
                    <b className="flex-1 font-semibold">{t}</b><span className={`tabular ${done ? "" : "text-slate"}`}>{a}</span>
                  </p>
                ))}
                <p className="mt-2.5 text-[13px] text-slate">$250 of $300 paid</p>
              </div>
            </HeroCards>
          </section>

          <section id="about" aria-labelledby="about-h" className={`${WRAP} scroll-mt-24 py-16 md:py-24`}>
            <div className="grid items-center gap-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-12">
              <div>
                <p className={EYEBROW}>About</p>
                <h2 id="about-h" className="mt-2.5 max-w-2xl text-4xl font-bold md:text-5xl xl:text-6xl">Money, made social.</h2>
                <p className="mt-3 text-lg text-slate">Your feed and your wallet in one place.</p>
              </div>
              <AboutScene />
            </div>
            {/* Four equal cards: one row on a wide screen, two by two on a tablet, stacked on a phone. */}
            <ul className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {FEATURES.map((f) => (
                <li key={f.title} className="glass grid grid-rows-[auto_auto_1fr] rounded-[1.75rem] p-6 md:p-7">
                  <span className={`justify-self-start rounded-full px-3.5 py-1.5 text-[13.5px] font-bold ${f.tone}`}>{f.tag}</span>
                  <h3 className="pt-10 text-2xl font-bold md:text-[1.7rem]">{f.title}</h3>
                  <p className="mt-2 text-slate">{f.body}</p>
                </li>
              ))}
            </ul>
          </section>

          <section id="watch" aria-labelledby="watch-h" className={`${WRAP} rise scroll-mt-24 pb-16 md:pb-24`}>
            <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
              <div>
                <p className={EYEBROW}>Watch</p>
                <h2 id="watch-h" className="mt-2.5 text-4xl font-bold md:text-5xl">See Senda in one minute.</h2>
                <p className="mt-3 max-w-[34rem] text-lg text-slate">Paying a friend, tipping a post and hiring someone safely, from start to finish.</p>
              </div>
              <Link href="/login" className="btn-outline h-12 px-6">Open Senda</Link>
            </div>
            <div className="mt-8"><VideoShowcase src="/video/senda-film-720.mp4" duration="1:00" title="the Senda film, one minute" /></div>
          </section>

          {traction && <div className="mb-16 md:mb-24"><Traction counts={traction} /></div>}

          <section id="how" aria-labelledby="how-h" className={`${WRAP} scroll-mt-24 pb-16 md:pb-24`}>
            <p className={EYEBROW}>How it works</p>
            <h2 id="how-h" className="mt-2.5 text-4xl font-bold md:text-5xl">Three steps, no crypto knowledge.</h2>
            <ol className="mt-11 grid gap-4 md:grid-cols-3">
              {STEPS.map(([t, b], i) => (
                <li key={t} className="glass rounded-[1.75rem] p-6 md:p-7">
                  <span aria-hidden className="grid size-[46px] place-items-center rounded-full bg-ink font-display text-xl font-bold text-white">{i + 1}</span>
                  <h3 className="mt-6 text-[1.35rem] font-bold">{t}</h3>
                  <p className="mt-1.5 text-slate">{b}</p>
                </li>
              ))}
            </ol>
          </section>

          <section id="roadmap" aria-labelledby="roadmap-h" className="scroll-mt-20 bg-ink text-white">
            <div className={`${WRAP} py-20 md:py-28`}>
              <h2 id="roadmap-h" className="text-4xl font-semibold md:text-5xl">Roadmap</h2>
              <p className="mt-3 text-lg text-white/70">We're in testnet now.</p>
              <ol className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {ROADMAP.map((r) => {
                  const now = r.when === "Now";
                  return (
                    <li key={r.title} aria-current={now ? "step" : undefined} className={`rounded-[var(--radius-sheet)] p-6 ${now ? "bg-mint text-ink" : "bg-ink-2"}`}>
                      <span className={`text-xs font-bold uppercase tracking-widest ${now ? "text-ink/70" : r.when === "Done" || r.when === "New" ? "text-mint" : "text-white/50"}`}>
                        {now && <span className="mr-2 inline-block size-2 animate-pulse rounded-full bg-ink align-middle" />}{r.when}
                      </span>
                      <h3 className="mt-6 text-2xl font-semibold">{r.title}</h3>
                      <p className={`mt-2 ${now ? "text-ink/80" : "text-white/70"}`}>{r.body}</p>
                    </li>
                  );
                })}
              </ol>
            </div>
          </section>

          <section id="team" aria-labelledby="team-h" className={`${WRAP} scroll-mt-24 py-16 md:py-24`}>
            <div className="grid gap-10 lg:grid-cols-[minmax(0,0.72fr)_minmax(0,2fr)] lg:items-center lg:gap-14">
              <div>
                <p className={EYEBROW}>Team</p>
                <h2 id="team-h" className="mt-2.5 text-4xl font-bold md:text-5xl">The people building Senda.</h2>
                <p className="mt-3 text-lg text-slate">Three people, one product.</p>
              </div>
              {/* Portrait cards with each person's initials as the artwork. The middle one sits a little lower. */}
              <ul className="grid gap-4 sm:grid-cols-3 sm:pb-8 lg:gap-5">
                {TEAM.map((m) => (
                  <li key={m.name} className={`team-card group grid grid-cols-[7.5rem_minmax(0,1fr)] overflow-hidden rounded-[1.75rem] bg-white card-lift sm:block sm:even:translate-y-8`}>
                    <div aria-hidden className={`team-art ${m.art} relative grid min-h-[7.5rem] place-items-center overflow-hidden sm:aspect-[5/4] xl:aspect-[4/3]`}>
                      <span className="team-dots" />
                      <span className="team-initials relative font-display font-bold leading-none tracking-[-0.06em]">{m.initials}</span>
                    </div>
                    <div className="self-center p-5 sm:p-6">
                      <h3 className="text-[1.3rem] font-bold leading-tight md:text-2xl">{m.name}</h3>
                      <p className="mt-3 flex flex-wrap gap-1.5">
                        {m.roles.map((r) => <span key={r} className="rounded-full bg-cloud px-3 py-1 text-[13px] font-bold text-ink ring-1 ring-line">{r}</span>)}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          {latestArticle && (
            <section id="latest" aria-labelledby="latest-h" className={`${WRAP} rise scroll-mt-24 pb-16 md:pb-24`}>
              <p className={EYEBROW}>Latest from Senda</p>
              <h2 id="latest-h" className="mt-2.5 text-4xl font-bold md:text-5xl">News from Senda and Stellar.</h2>
              <LatestFeature article={latestArticle} outside={OUTSIDE_NEWS} />
            </section>
          )}

          <section id="partners" aria-labelledby="partners-h" className="scroll-mt-20 border-y border-line bg-white/80">
            <div className={`${WRAP} pt-16 md:pt-20`}>
              <h2 id="partners-h" className="text-4xl font-semibold md:text-5xl">Partners</h2>
              <p className="mt-3 text-lg text-slate">The network, tools and community Senda is built with.</p>
            </div>
            <div className="pb-14 pt-8 md:pb-16"><Partners /></div>
          </section>

          <section id="faq" aria-labelledby="faq-h" className={`${WRAP} scroll-mt-24 py-16 md:py-24`}>
            <div className="grid gap-8 lg:grid-cols-[1fr_1.7fr]">
              <div>
                <p className={EYEBROW}>Questions</p>
                <h2 id="faq-h" className="mt-2.5 text-4xl font-bold md:text-5xl">Good to know.</h2>
              </div>
              <div className="border-b border-line">
                {FAQ.map((f, i) => (
                  <details key={f.q} open={i === 0} className="group border-t border-line">
                    <summary className="tap flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-[1.08rem] font-bold [&::-webkit-details-marker]:hidden">
                      {f.q}
                      <span aria-hidden className="font-display text-2xl font-medium text-cobalt transition-transform group-open:rotate-45">+</span>
                    </summary>
                    <p className="max-w-[62ch] pb-5 text-slate">{f.a}</p>
                  </details>
                ))}
              </div>
            </div>
          </section>

          <section aria-labelledby="try-h" className={`${WRAP} pb-16 md:pb-20`}>
            <div className="rounded-[2.1rem] bg-ink px-6 py-12 text-center text-white md:py-16">
              <h2 id="try-h" className="text-[clamp(2rem,5vw,3.4rem)] font-bold">Try Senda today.</h2>
              <p className="mx-auto mt-3 max-w-[30rem] text-[#C9D3E6]">Free preview with test money. Nothing real moves yet.</p>
              <Link href="/login" className="btn grad mt-7 h-[3.4rem] px-8 text-[17px] hover:brightness-110">Open Senda</Link>
            </div>
          </section>
        </main>

        <footer className="border-t border-line bg-cloud/70">
          <div className={`${WRAP} flex flex-col gap-4 py-7 text-sm text-slate md:flex-row md:items-center md:justify-between`}>
            <div className="flex flex-col gap-1">
              <p className="flex items-center gap-2"><Logo size={20} /> © {new Date().getFullYear()} Senda. Built on Stellar. Testnet preview.</p>
              <nav aria-label="Privacy" className="flex flex-wrap items-center gap-x-5">
                <Link href="/privacy" className="tap inline-flex items-center font-semibold text-ink underline underline-offset-4 hover:text-cobalt-deep">Privacy</Link>
                <CookieSettingsButton className="tap inline-flex items-center font-semibold text-ink underline underline-offset-4 hover:text-cobalt-deep" />
              </nav>
            </div>
            <ul aria-label="Contact Senda" className="flex flex-wrap items-center gap-2">
              <li>
                {/* Opens a new message to Senda in Gmail, with the address filled in. */}
                <a href={EMAIL_COMPOSE_URL} target="_blank" rel="noopener noreferrer" title={`Email ${CONTACT_EMAIL}`} aria-label={`Email ${CONTACT_EMAIL} (opens Gmail in a new tab)`} className="tap inline-flex items-center gap-2 rounded-full bg-white px-4 font-semibold text-ink ring-1 ring-line transition-colors hover:text-cobalt-deep hover:ring-cobalt/40">
                  <Mail size={17} aria-hidden="true" />
                  {CONTACT_EMAIL}
                </a>
              </li>
              {SOCIALS.map((s) => (
                <li key={s.href}>
                  <a href={s.href} target="_blank" rel="noopener noreferrer" title={s.label} aria-label={`${s.label} (opens in a new tab)`} className="tap inline-flex items-center justify-center rounded-full bg-ink text-white transition-colors hover:bg-cobalt-deep">
                    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d={s.icon.path} fill="currentColor" /></svg>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </footer>
      </div>
      <CookieNotice />
    </div>
  );
}
