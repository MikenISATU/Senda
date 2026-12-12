import type { ReactNode } from "react";
import * as instaward from "./senda-stellar-instaward";

/**
 * Senda's articles live in this folder as plain files. No CMS and no database.
 *
 * To publish a new article:
 *   1. copy senda-stellar-instaward.tsx to <new-slug>.tsx and change its details and text
 *   2. put its cover in public/blog/<new-slug>/ (cover.png at 1200 x 630, cover.webp at twice that)
 *   3. add it to the list below
 * The newest article becomes the "Latest from Senda" feature on the homepage,
 * gets its own page at /blog/<slug>, and is added to the site map.
 *
 * All of that is switched on and off in one place: SHOW_ARTICLES below.
 */
export type Article = {
  /** The last part of the address: /blog/<slug>. Lower-case letters, numbers and dashes. */
  slug: string;
  title: string;
  /** One or two sentences. Shown on the homepage, under the title, and in search results. */
  description: string;
  /** The title search engines and link previews use. Keep it under 60 characters. */
  seoTitle: string;
  /** Keep it under 160 characters. */
  seoDescription: string;
  category: string;
  /** The day it was published, as YYYY-MM-DD. */
  date: string;
  author: { name: string; role: string; initials: string };
  cover: { png: string; webp: string; width: number; height: number; alt: string };
  /** A plain-text copy of the article, used to work out the reading time. */
  text: string;
  Body: () => ReactNode;
};

const ALL: Article[] = [instaward.article];

/**
 * One switch for everything visitors can see of the articles: the "Latest from
 * Senda" section on the homepage, the article pages at /blog/<slug>, and their
 * lines in the site map.
 *
 *   false = hidden. The article files and covers stay in the project, untouched.
 *   true  = shown again, exactly as before.
 */
export const SHOW_ARTICLES: boolean = false;

/** Every article in the project, newest first, whether it is shown or not. */
export const allArticles: Article[] = [...ALL].sort((a, b) => b.date.localeCompare(a.date));
/** The articles visitors can see, newest first. Empty while SHOW_ARTICLES is false. */
export const articles: Article[] = SHOW_ARTICLES ? allArticles : [];
export const latestArticle: Article | undefined = articles[0];
export const findArticle = (slug: string) => articles.find((a) => a.slug === slug);
export const articlePath = (a: Pick<Article, "slug">) => `/blog/${a.slug}`;

/** Whole minutes at an easy reading pace, never less than one. */
export const readingMinutes = (a: Pick<Article, "text">) => Math.max(1, Math.ceil(a.text.trim().split(/\s+/).length / 200));

/** "12 December 2026". Fixed to UTC so the server and every visitor see the same day. */
export const formatDate = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
