/**
 * News from outside Senda that sits beside our own articles on the homepage.
 * Each item is a link out: a title, one line of our own words, and where it goes.
 * Nothing is copied from the pages themselves. To add one, add an entry; to change a title, edit it here.
 */
export type OutsideNews = {
  id: string;
  /** Who published it, as shown on the card. */
  source: string;
  /** What kind of thing it is, shown as a small label. */
  kind: "Article" | "Post" | "Report";
  title: string;
  summary: string;
  url: string;
  /** The short address shown on the link, for example "risein.com". */
  host: string;
  /** Which of Senda's colours the card's cover uses when there is no picture. */
  tone: "cobalt" | "ink" | "mint";
  /** A cover picture, kept in public/news. Only add one you are allowed to show. */
  cover?: { webp: string; fallback: string; width: number; height: number };
};

export const OUTSIDE_NEWS: OutsideNews[] = [
  {
    id: "risein-instawards-dec-2026",
    source: "Rise In",
    kind: "Article",
    title: "Stellar Instawards December 2026: 22 Philippine projects approved for $110K",
    summary: "Rise In's write-up of the December round of Stellar Instawards in the Philippines.",
    url: "https://www.risein.com/blog/stellar-instawards-december-2026-22-philippine-projectsapproved-for-110k",
    host: "risein.com",
    tone: "cobalt",
    // The article's own cover, supplied by the team.
    cover: { webp: "/news/risein-instawards-dec-2026.webp", fallback: "/news/risein-instawards-dec-2026.jpg", width: 999, height: 547 },
  },
  {
    id: "buildonstellar-post",
    source: "Build on Stellar",
    kind: "Post",
    title: "Stellar 2026: Unwrapped",
    summary: "Stellar's year-end live show on X, YouTube and LinkedIn, 22 December 2026. Shared by @BuildOnStellar.",
    url: "https://x.com/BuildOnStellar/status/2133314305047269720",
    host: "x.com",
    tone: "ink",
    // The show's own announcement picture, supplied by the team.
    cover: { webp: "/news/stellar-2026-unwrapped.webp", fallback: "/news/stellar-2026-unwrapped.jpg", width: 1400, height: 797 },
  },
  {
    id: "stellar-2026-in-review",
    source: "Stellar",
    kind: "Report",
    title: "Stellar 2026 in review",
    summary: "The Stellar Development Foundation looks back at the network's year.",
    url: "https://stellar.org/2026-year-in-review",
    host: "stellar.org",
    tone: "mint",
    // The top of Stellar's own review page, supplied by the team and trimmed to the cover shape.
    cover: { webp: "/news/stellar-2026-in-review.webp", fallback: "/news/stellar-2026-in-review.jpg", width: 1294, height: 679 },
  },
];
