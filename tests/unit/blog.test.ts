import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { articlePath, articles, findArticle, formatDate, latestArticle, readingMinutes } from "@/content/blog";

describe("articles", () => {
  it("every article has what its page, the homepage feature and link previews need", () => {
    expect(articles.length).toBeGreaterThan(0);
    expect(new Set(articles.map((a) => a.slug)).size).toBe(articles.length);
    for (const a of articles) {
      expect(a.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(a.title.length).toBeGreaterThan(10);
      expect(a.seoTitle.length).toBeLessThanOrEqual(60);
      expect(a.seoDescription.length).toBeLessThanOrEqual(160);
      expect(a.description.length).toBeGreaterThan(40);
      expect(a.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isNaN(Date.parse(`${a.date}T00:00:00Z`))).toBe(false);
      expect(a.author.name && a.author.role && a.author.initials).toBeTruthy();
      expect(a.cover.alt.length).toBeGreaterThan(20);
      // The cover files are really there, at the size link previews expect.
      for (const file of [a.cover.png, a.cover.webp]) expect(existsSync(`public${file}`), file).toBe(true);
      const png = readFileSync(`public${a.cover.png}`);
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([a.cover.width, a.cover.height]);
      expect([a.cover.width, a.cover.height]).toEqual([1200, 630]);
      expect(articlePath(a)).toBe(`/blog/${a.slug}`);
      expect(findArticle(a.slug)).toBe(a);
      expect(readingMinutes(a)).toBeGreaterThanOrEqual(1);
    }
  });

  it("the newest article is the homepage feature", () => {
    const newest = [...articles].sort((a, b) => b.date.localeCompare(a.date))[0];
    expect(latestArticle).toBe(newest);
    expect(findArticle("not-an-article")).toBeUndefined();
  });

  it("the first article says what was agreed, and nothing that was not", () => {
    const a = findArticle("senda-stellar-instaward")!;
    expect(a.title).toBe("From a Startup Idea to First Place: Senda's Journey to Stellar");
    expect(a.category).toBe("Company milestones");
    expect(a.text).toContain("accepted into the Stellar Instawards program");
    expect(a.text).toContain("Any funding that follows is tied to an agreed project plan");
    // No amounts and no claim of partnership or of money received.
    expect(a.text).not.toMatch(/\$\s?\d|\d\s?(USD|XLM|USDC)|partner|received funding|awarded \d/i);
    expect(readingMinutes(a)).toBe(2);
  });

  it("works out reading time and writes dates the same way everywhere", () => {
    expect(readingMinutes({ text: "one two three" })).toBe(1);
    expect(readingMinutes({ text: Array(401).fill("word").join(" ") })).toBe(3);
    expect(formatDate("2026-12-12")).toBe("12 December 2026");
    expect(formatDate("2027-01-01")).toBe("1 January 2027");
  });
});
