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

// "w-full" matters: the slot is a flex box, so without it a card with little text would only be as wide as its words
// and leave a gap beside it. Every card fills its slot, whatever it says.
const CARD = "news-card flex h-full w-full min-w-0 flex-col overflow-hidden rounded-[1.6rem] bg-white";
// "relative" keeps hidden screen-reader text inside its card. Without it that text sits outside the
// row's scrolling box and makes the whole page scroll sideways.
const SLOT = "relative flex shrink-0 basis-[84%] snap-start min-[480px]:basis-[72%] md:basis-[calc(50%-0.625rem)]";

/** One of Senda's own articles as a card in the news row. */
function ArticleCard({ article }: { article: Article }) {
  const href = articlePath(article);
  return (
    <li className={SLOT}>
      <article className={CARD}>
        <Link href={href} aria-label={`Read: ${article.title}`} tabIndex={-1} className="cover-link block overflow-hidden"><ArticleCover article={article} className="news-cover" /></Link>
        <div className="flex flex-1 flex-col p-4 sm:p-5 md:p-6">
          <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[13px] font-semibold text-slate sm:text-sm">
            <span className="rounded-full bg-cobalt-soft px-3 py-1 text-[13px] font-bold text-cobalt-deep">{article.category}</span>
            <time dateTime={article.date}>{formatDate(article.date)}</time>
            <span>{readingMinutes(article)} min read</span>
          </p>
          <h3 className="mt-2.5 text-[clamp(1.15rem,2vw,1.6rem)] font-bold leading-[1.15] sm:mt-3"><Link href={href} className="hover:underline hover:decoration-cobalt hover:underline-offset-4">{article.title}</Link></h3>
          <p className="mt-2 line-clamp-3 text-[15px] text-slate sm:text-base">{article.description}</p>
          {/* On a phone the button takes the full width under the author; from tablet up they share a row. */}
          <div className="mt-auto flex flex-col gap-3 pt-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:pt-5">
            <p className="flex items-center gap-2.5 leading-tight">
              <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-cobalt font-display text-sm font-bold text-white">{article.author.initials}</span>
              <span><b className="block">{article.author.name}</b><span className="text-sm text-slate">{article.author.role}</span></span>
            </p>
            <Link href={href} className="btn-ink h-11 w-full justify-center px-5 sm:w-auto">Read full story <span aria-hidden>→</span></Link>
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
          {item.cover ? (
            // The picture fills the same shape as the other covers; anything outside it is trimmed evenly.
            <picture className="block" style={{ aspectRatio: ratio }}>
              <source srcSet={item.cover.webp} type="image/webp" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={item.cover.fallback} alt="" width={item.cover.width} height={item.cover.height} loading="lazy" decoding="async" className="news-cover block size-full object-cover" />
            </picture>
          ) : (
            <span className={`news-cover relative flex w-full flex-col justify-between p-4 text-white sm:p-5 md:p-7 ${TONE[item.tone]}`} style={{ aspectRatio: ratio }}>
              <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/75 sm:text-xs">From the Stellar ecosystem</span>
              <span className="font-display text-[clamp(1.6rem,4.2vw,3.2rem)] font-bold leading-none">{item.source}</span>
            </span>
          )}
        </a>
        <div className="flex flex-1 flex-col p-4 sm:p-5 md:p-6">
          <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[13px] font-semibold text-slate sm:text-sm">
            <span className="rounded-full bg-mint-soft px-3 py-1 text-[13px] font-bold text-mint-deep">{item.kind}</span>
            <span>{item.source}</span>
          </p>
          <h3 className="mt-2.5 text-[clamp(1.15rem,2vw,1.6rem)] font-bold leading-[1.15] sm:mt-3">
            <a href={item.url} target="_blank" rel="noopener noreferrer" className="hover:underline hover:decoration-cobalt hover:underline-offset-4">{item.title}<span className="sr-only"> (opens in a new tab)</span></a>
          </h3>
          <p className="mt-2 line-clamp-3 text-[15px] text-slate sm:text-base">{item.summary}</p>
          <div className="mt-auto pt-4 sm:pt-5">
            <a href={item.url} target="_blank" rel="noopener noreferrer" aria-label={`Read on ${item.host}: ${item.title} (opens in a new tab)`} className="btn-outline h-11 w-full justify-center px-5 sm:w-auto">Read on {item.host} <span aria-hidden>↗</span></a>
          </div>
        </div>
      </article>
    </li>
  );
}

/**
 * The news row on the homepage: Senda's newest article first, then news from the Stellar ecosystem.
 * Half-width cards in a row that moves on by itself when there are more than three (see NewsScroller).
 */
export function LatestFeature({ article, outside }: { article: Article; outside: OutsideNews[] }) {
  return (
    <NewsScroller label="News from Senda and the Stellar ecosystem" count={1 + outside.length}>
      <ArticleCard article={article} />
      {outside.map((item) => <OutsideCard key={item.id} item={item} ratio={`${article.cover.width} / ${article.cover.height}`} />)}
    </NewsScroller>
  );
}
