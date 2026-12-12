import Link from "next/link";
import { articlePath, formatDate, readingMinutes, type Article } from "@/content/blog";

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

/**
 * "Latest from Senda" on the homepage: the newest article as one large feature.
 * Text on the left and the cover on the right on a wide screen; cover first on a phone.
 * There is deliberately no carousel, list or "view all" link while there is one article.
 */
export function LatestFeature({ article }: { article: Article }) {
  const href = articlePath(article);
  return (
    <div className="mt-10 grid items-center gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:gap-14">
      <Link href={href} aria-label={`Read: ${article.title}`} tabIndex={-1} className="cover-link block overflow-hidden rounded-[clamp(1rem,2.2vw,1.6rem)] bg-white card-lift lg:order-2">
        <ArticleCover article={article} />
      </Link>
      <div>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm font-semibold text-slate">
          <span className="rounded-full bg-cobalt-soft px-3.5 py-1.5 text-[13px] font-bold text-cobalt-deep">{article.category}</span>
          <time dateTime={article.date}>{formatDate(article.date)}</time>
          <span>{readingMinutes(article)} min read</span>
        </p>
        <h3 className="mt-4 text-[clamp(1.6rem,3vw,2.5rem)] font-bold leading-[1.1]"><Link href={href} className="hover:underline hover:decoration-cobalt hover:underline-offset-4">{article.title}</Link></h3>
        <p className="mt-3 max-w-[34rem] text-[1.05rem] text-slate">{article.description}</p>
        <div className="mt-5 flex items-center gap-3">
          <span aria-hidden className="grid size-[46px] shrink-0 place-items-center rounded-full bg-cobalt font-display text-[15px] font-bold text-white">{article.author.initials}</span>
          <p className="leading-tight"><b className="block">{article.author.name}</b><span className="text-sm text-slate">{article.author.role}</span></p>
        </div>
        <Link href={href} className="btn-ink mt-6 h-12 px-6">Read full story <span aria-hidden>→</span></Link>
      </div>
    </div>
  );
}
