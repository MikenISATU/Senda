import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { siFacebook, siX } from "simple-icons";
import { Backdrop } from "@/components/Backdrop";
import { CopyLink } from "@/components/landing/CopyLink";
import { ArticleCover } from "@/components/landing/LatestFeature";
import { Logo } from "@/components/Logo";
import { articlePath, articles, findArticle, formatDate, readingMinutes } from "@/content/blog";
import { SITE_NAME, SITE_URL, X_HANDLE } from "@/lib/site";

type Props = { params: Promise<{ slug: string }> };

// Every article is built ahead of time. An address that is not in the list is a plain "not found".
export const dynamicParams = false;
export const generateStaticParams = () => articles.map((a) => ({ slug: a.slug }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const a = findArticle((await params).slug);
  if (!a) return {};
  const url = articlePath(a);
  const image = { url: a.cover.png, width: a.cover.width, height: a.cover.height, alt: a.cover.alt };
  return {
    title: a.seoTitle,
    description: a.seoDescription,
    alternates: { canonical: url },
    authors: [{ name: `${a.author.name}, ${a.author.role}` }],
    openGraph: { type: "article", url, siteName: SITE_NAME, title: a.seoTitle, description: a.seoDescription, publishedTime: `${a.date}T00:00:00Z`, authors: [a.author.name], images: [image] },
    twitter: { card: "summary_large_image", site: X_HANDLE, creator: X_HANDLE, title: a.seoTitle, description: a.seoDescription, images: [image] },
  };
}

const WRAP = "mx-auto w-full max-w-[1760px] px-5 md:px-8 2xl:px-12";
const COLUMN = "mx-auto w-full max-w-[46rem]";

function Share({ url, title }: { url: string; title: string }) {
  const u = encodeURIComponent(url);
  const links = [
    { label: "Share on X", href: `https://twitter.com/intent/tweet?url=${u}&text=${encodeURIComponent(title)}`, icon: siX.path },
    { label: "Share on LinkedIn", href: `https://www.linkedin.com/sharing/share-offsite/?url=${u}`, icon: null },
    { label: "Share on Facebook", href: `https://www.facebook.com/sharer/sharer.php?u=${u}`, icon: siFacebook.path },
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="mr-1 text-sm font-bold text-slate">Share</span>
      {links.map((l) => (
        <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer" title={l.label} aria-label={`${l.label} (opens in a new tab)`} className="tap inline-flex items-center justify-center rounded-full bg-ink text-white transition-colors hover:bg-cobalt-deep">
          {l.icon ? <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden focusable="false"><path d={l.icon} fill="currentColor" /></svg> : <span aria-hidden className="font-display text-[15px] font-bold">in</span>}
        </a>
      ))}
      <CopyLink url={url} />
    </div>
  );
}

export default async function ArticlePage({ params }: Props) {
  const a = findArticle((await params).slug);
  if (!a) notFound();
  const url = `${SITE_URL}${articlePath(a)}`;
  const minutes = readingMinutes(a);
  // Tells search engines this is an article, who wrote it and when.
  const data = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: a.title,
    description: a.seoDescription,
    image: [`${SITE_URL}${a.cover.png}`],
    datePublished: `${a.date}T00:00:00Z`,
    dateModified: `${a.date}T00:00:00Z`,
    articleSection: a.category,
    author: { "@type": "Person", name: a.author.name, jobTitle: a.author.role },
    publisher: { "@type": "Organization", "@id": `${SITE_URL}/#organization`, name: SITE_NAME, logo: { "@type": "ImageObject", url: `${SITE_URL}/logo.png` } },
    mainEntityOfPage: url,
  };
  const back = (
    <Link href="/#latest" className="tap inline-flex items-center gap-2 font-bold text-slate hover:text-ink"><span aria-hidden>←</span> Latest from Senda</Link>
  );

  return (
    <div className="relative min-h-dvh bg-cloud text-ink">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />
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
          <article>
            <div className={COLUMN}>
              {back}
              <p className="mt-4"><span className="rounded-full bg-cobalt-soft px-3.5 py-1.5 text-[13px] font-bold text-cobalt-deep">{a.category}</span></p>
              <h1 className="mt-4 text-[clamp(2rem,5vw,3.4rem)] font-bold leading-[1.04] tracking-[-0.03em]">{a.title}</h1>
              <p className="mt-4 text-[clamp(1.08rem,1.7vw,1.3rem)] text-slate">{a.description}</p>
              <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-y border-line py-4">
                <div className="flex items-center gap-3">
                  <span aria-hidden className="grid size-[46px] shrink-0 place-items-center rounded-full bg-cobalt font-display text-[15px] font-bold text-white">{a.author.initials}</span>
                  <p className="leading-tight">
                    <b className="block">{a.author.name}</b>
                    <span className="text-sm text-slate">{a.author.role} · <time dateTime={a.date}>{formatDate(a.date)}</time> · {minutes} min read</span>
                  </p>
                </div>
                <Share url={url} title={a.title} />
              </div>
            </div>

            <figure className="mx-auto mt-8 max-w-[62rem] overflow-hidden rounded-[clamp(1rem,2.2vw,1.6rem)] bg-white card-lift">
              <ArticleCover article={a} priority />
            </figure>

            <div className={`${COLUMN} article-prose mt-10 max-w-[41rem]`}><a.Body /></div>

            <div className={`${COLUMN} mt-10 flex flex-wrap items-center justify-between gap-4 border-y border-line py-4`}>
              <Share url={url} title={a.title} />
              {back}
            </div>

            <aside aria-label="About Senda" className="glass mx-auto mt-9 max-w-[41rem] rounded-[1.4rem] p-5 md:p-6">
              <b>About Senda</b>
              <p className="mt-1.5 text-slate">Senda is a social wallet on Stellar. Pay friends by username, tip creators and hire people safely. It is a free preview with test money today. <Link href="/" className="link">See how it works</Link>.</p>
            </aside>
            <p className="mx-auto mt-5 max-w-[41rem] text-[12.5px] text-slate">Stellar is a trademark of the Stellar Development Foundation. Senda is an independent project and is not affiliated with, sponsored by or endorsed by the Stellar Development Foundation.</p>
          </article>
        </main>

        <footer className="border-t border-line bg-cloud/70">
          <div className={`${WRAP} flex items-center gap-2 py-7 text-sm text-slate`}><Logo size={20} /> © {new Date().getFullYear()} Senda. Built on Stellar. Testnet preview.</div>
        </footer>
      </div>
    </div>
  );
}
