import Link from "next/link";
import { articlePath, formatDate, readingMinutes, type Article } from "@/content/blog";
import type { OutsideNews } from "@/content/news";
import { NewsScroller } from "./NewsScroller";

/** The cover picture of an article: a sharp WebP for the page, with the PNG as a fallback. */
export function ArticleCover({ article, priority = false, className = "" }: { article: Article; priority?: boolean; className?: string }) {
  return (
    <picture>
      <source srcSet={article.cover.webp} type="image/webp" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={article.cover.png} alt={article.cover.alt} width={article.cover.width} height={article.cover.height} loading={priority ? "eager" : "lazy"} decoding="async" className={`block h-auto w-full ${className}`} />
    </picture>
  );
}

const CARD = "news-card flex h-full flex-col overflow-hidden rounded-[1.6rem] bg-white card-lift";
// "relative" keeps hidden screen-reader text inside its card. Without it that text sits outside the
// row's scrolling box and makes the whole page scroll sideways.
const SLOT = "relative flex shrink-0 basis-[86%] snap-start sm:basis-[calc(50%-0.625rem)]";

/** One of Senda's own articles as a card in the news row. */
function ArticleCard({ article }: { article: Article }) {
  const href = articlePath(article);
  return (
    <li className={SLOT}>
      <article className={CARD}>
        <Link href={href} aria-label={`Read: ${article.title}`} tabIndex={-1} className="cover-link block overflow-hidden"><ArticleCover article={article} className="news-cover" /></Link>
        <div className="flex flex-1 flex-col p-5 md:p-6">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm font-semibold text-slate">
            <span className="rounded-full bg-cobalt-soft px-3 py-1 text-[13px] font-bold text-cobalt-deep">{article.category}</span>
            <time dateTime={article.date}>{formatDate(article.date)}</time>
            <span>{readingMinutes(article)} min read</span>
          </p>
          <h3 className="mt-3 text-[clamp(1.25rem,2vw,1.6rem)] font-bold leading-[1.15]"><Link href={href} className="hover:underline hover:decoration-cobalt hover:underline-offset-4">{article.title}</Link></h3>
          <p className="mt-2 text-slate">{article.description}</p>
          <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-5">
            <p className="flex items-center gap-2.5 leading-tight">
              <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-cobalt font-display text-sm font-bold text-white">{article.author.initials}</span>
              <span><b className="block">{article.author.name}</b><span className="text-sm text-slate">{article.author.role}</span></span>
            </p>
            <Link href={href} className="btn-ink h-11 px-5">Read full story <span aria-hidden>→</span></Link>
          </div>
        </div>
      </article>
    </li>
  );
}

const TONE: Record<OutsideNews["tone"], string> = {
  cobalt: "bg-[linear-gradient(135deg,#2A46B8_0%,#17307A_100%)]",
  ink: "bg-[linear-gradient(135deg,#101B2D_0%,#22314D_100%)]",
  mint: "bg-[linear-gradient(135deg,#0E5E57_0%,#17307A_100%)]",
};

/** A piece of news from somewhere else: its publisher, a title, one line of our own words, and a link out. */
function OutsideCard({ item, ratio }: { item: OutsideNews; ratio: string }) {
  return (
    <li className={SLOT}>
      <article className={CARD}>
        {/* A drawn cover in Senda's colours with the publisher's name. No picture is taken from the other site. */}
        <a href={item.url} target="_blank" rel="noopener noreferrer" tabIndex={-1} aria-hidden className="cover-link block overflow-hidden">
          <span className={`news-cover relative flex w-full flex-col justify-between p-5 text-white md:p-7 ${TONE[item.tone]}`} style={{ aspectRatio: ratio }}>
            <span className="text-xs font-bold uppercase tracking-[0.14em] text-white/75">From the Stellar ecosystem</span>
            <span className="font-display text-[clamp(1.8rem,4.2vw,3.2rem)] font-bold leading-none">{item.source}</span>
          </span>
        </a>
        <div className="flex flex-1 flex-col p-5 md:p-6">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm font-semibold text-slate">
            <span className="rounded-full bg-mint-soft px-3 py-1 text-[13px] font-bold text-mint-deep">{item.kind}</span>
            <span>{item.source}</span>
          </p>
          <h3 className="mt-3 text-[clamp(1.25rem,2vw,1.6rem)] font-bold leading-[1.15]">
            <a href={item.url} target="_blank" rel="noopener noreferrer" className="hover:underline hover:decoration-cobalt hover:underline-offset-4">{item.title}<span className="sr-only"> (opens in a new tab)</span></a>
          </h3>
          <p className="mt-2 text-slate">{item.summary}</p>
          <div className="mt-auto pt-5">
            <a href={item.url} target="_blank" rel="noopener noreferrer" aria-label={`Read on ${item.host}: ${item.title} (opens in a new tab)`} className="btn-outline h-11 px-5">Read on {item.host} <span aria-hidden>↗</span></a>
          </div>
        </div>
      </article>
    </li>
  );
}

/**
 * The news row on the homepage: Senda's newest article first, then news from the Stellar ecosystem.
 * Half-width cards that move sideways with the arrow buttons (see NewsScroller).
 */
export function LatestFeature({ article, outside }: { article: Article; outside: OutsideNews[] }) {
  return (
    <NewsScroller label="News from Senda and the Stellar ecosystem">
      <ArticleCard article={article} />
      {outside.map((item) => <OutsideCard key={item.id} item={item} ratio={`${article.cover.width} / ${article.cover.height}`} />)}
    </NewsScroller>
  );
}
