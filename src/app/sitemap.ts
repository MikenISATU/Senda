import type { MetadataRoute } from "next";
import { articlePath, articles } from "@/content/blog";
import { SITE_URL } from "@/lib/site";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE_URL}/`, lastModified: new Date(), changeFrequency: "weekly", priority: 1 },
    ...articles.map((a) => ({ url: `${SITE_URL}${articlePath(a)}`, lastModified: new Date(`${a.date}T00:00:00Z`), changeFrequency: "monthly" as const, priority: 0.7 })),
  ];
}
