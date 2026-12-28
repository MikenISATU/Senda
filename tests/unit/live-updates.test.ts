/**
 * Live updates and non-blocking actions:
 *  - which notifications earn a pop-up, what it says and where it leads;
 *  - the Notifications page opening already filled;
 *  - the photo preview in the post box;
 *  - the currency sitting beside the amount on the new-job form.
 * The pieces that only exist in a browser (the pop-up line itself, a tip sent in the background)
 * are checked by hand in a browser; here are the rules they follow.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const answers: Record<string, unknown> = {};
let config: Record<string, unknown> = { escrowConfigured: true, network: "testnet" };
vi.mock("swr", () => ({
  default: (key: string | null) => ({ data: key ? answers[key] : undefined, error: undefined, mutate: () => undefined, isLoading: false }),
  useSWRConfig: () => ({ mutate: () => undefined }),
}));
vi.mock("@/lib/client/session", () => ({ useSession: () => ({ api: async () => ({}), status: "ready", supabaseToken: null, profile: { id: "me", username: "miken", display_name: "Miken", avatar_url: null, bio: "" }, wallet: "GD3SXKJ6EW5PEZZUBHVXHFUJS3RQLQ7UE4XBVQUESDWB3LNWYFVQ4DOA", config }) }));
vi.mock("@/components/app/AppShell", () => ({ PageHeader: ({ title, children }: { title: string; children?: unknown }) => createElement("div", null, createElement("h1", null, title), children as never) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement("a", { href, ...rest }, children as never) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }), usePathname: () => "/home" }));
vi.mock("@/lib/client/upload", () => ({ uploadFile: async () => ({ path: "p", bucket: "b", token: "t" }) }));

import { CHECK_MS, newestTime, newNotices, NOTIFICATIONS_KEY, noticeHref, noticePopup, type Notice } from "@/lib/client/notifications";
import { MAX_FILES, previewKind } from "@/components/app/Composer";

/** Screens use the app's pop-ups for errors, so they are rendered inside the same provider the app gives them. */
const inApp = async (el: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement((await import("@/components/ui/Dialogs")).DialogProvider, null, el));
const html = async (path: string) => inApp(createElement((await import(path)).default));
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const gab = { id: "gab", username: "gab3", display_name: "Gab", bio: "", avatar_url: null, follower_count: 0, following_count: 0, role: "user", created_at: "2026-12-01T00:00:00Z" } as unknown as Notice["actor"];
const n = (id: string, at: string, over: Partial<Notice> = {}): Notice => ({ id, type: "tip", body: "tipped you 2 USDC", entity_type: "tx", entity_id: "t1", read_at: null, created_at: at, actor: gab, ...over });

beforeEach(() => { for (const k of Object.keys(answers)) delete answers[k]; config = { escrowConfigured: true, network: "testnet" }; });

describe("which notifications earn a pop-up", () => {
  const list = [n("c", "2026-12-28T10:00:05Z"), n("b", "2026-12-28T10:00:00Z"), n("a", "2026-12-28T09:00:00Z")];

  it("pops up nothing the first time the list is seen, so signing in does not replay old notifications", () => {
    expect(newNotices(list, null)).toEqual([]);
  });
  it("counts only what came in after the newest one already known", () => {
    expect(newNotices(list, "2026-12-28T10:00:00Z").map((x) => x.id)).toEqual(["c"]);
    expect(newNotices(list, "2026-12-28T08:00:00Z").map((x) => x.id)).toEqual(["c", "b", "a"]);
    expect(newNotices(list, "2026-12-28T10:00:05Z")).toEqual([]);
  });
  it("leaves out one that has already been opened", () => {
    const opened = [n("c", "2026-12-28T10:00:05Z", { read_at: "2026-12-28T10:00:06Z" }), ...list.slice(1)];
    expect(newNotices(opened, "2026-12-28T09:30:00Z").map((x) => x.id)).toEqual(["b"]);
  });
  it("remembers the newest time, and keeps the old one for an empty list", () => {
    expect(newestTime(list, "1970-01-01T00:00:00.000Z")).toBe("2026-12-28T10:00:05Z");
    expect(newestTime([], "2026-12-28T10:00:05Z")).toBe("2026-12-28T10:00:05Z");
    // A list that is older than what is known never moves the mark backwards.
    expect(newestTime([list[2]], "2026-12-28T10:00:05Z")).toBe("2026-12-28T10:00:05Z");
  });
});

describe("what the pop-up says and where it leads", () => {
  it("names the person and what they did, and opens the thing it is about", () => {
    expect(noticePopup([n("a", "2026-12-28T10:00:00Z")])).toEqual({ label: "@gab3 tipped you 2 USDC", href: "/wallet" });
    expect(noticePopup([n("a", "2026-12-28T10:00:00Z", { body: "commented on your post", entity_type: "post", entity_id: "p9" })])).toEqual({ label: "@gab3 commented on your post", href: "/p/p9" });
  });
  it("works for a notification with nobody behind it", () => {
    expect(noticePopup([n("a", "2026-12-28T10:00:00Z", { actor: null, body: "Your job was funded", entity_type: "job", entity_id: "j1" })])).toEqual({ label: "Your job was funded", href: "/jobs/j1" });
  });
  it("gives one line with a count when several arrive together", () => {
    expect(noticePopup([n("a", "2026-12-28T10:00:00Z"), n("b", "2026-12-28T10:00:01Z"), n("c", "2026-12-28T10:00:02Z")])).toEqual({ label: "3 new notifications", href: "/notifications" });
    expect(noticePopup([n("a", "2026-12-28T10:00:00Z"), n("b", "2026-12-28T10:00:01Z")])).toEqual({ label: "2 new notifications", href: "/notifications" });
  });
  it("gives nothing when there is nothing new", () => {
    expect(noticePopup([])).toBeNull();
  });
  it("leads to the right place for every kind", () => {
    expect(noticeHref({ entity_type: "post", entity_id: "p1", actor: gab })).toBe("/p/p1");
    expect(noticeHref({ entity_type: "job", entity_id: "j1", actor: gab })).toBe("/jobs/j1");
    expect(noticeHref({ entity_type: "conversation", entity_id: "c1", actor: gab })).toBe("/messages/c1");
    expect(noticeHref({ entity_type: "tx", entity_id: "t1", actor: gab })).toBe("/wallet");
    expect(noticeHref({ entity_type: null, entity_id: null, actor: gab })).toBe("/u/gab3");
    expect(noticeHref({ entity_type: null, entity_id: null, actor: null })).toBe("/home");
  });
});

describe("how often the number on the bell is re-checked", () => {
  it("checks every 10 seconds without the live link, and keeps a slower safety check with it", () => {
    expect(CHECK_MS.notLive).toBe(10_000);
    expect(CHECK_MS.live).toBeGreaterThan(CHECK_MS.notLive);
    expect(CHECK_MS.live).toBeLessThanOrEqual(60_000);
  });
});

describe("Notifications page", () => {
  it("opens already filled when the list has been loaded by the bell", async () => {
    answers[NOTIFICATIONS_KEY] = [n("a", new Date().toISOString())];
    const t = text(await html("@/app/(app)/notifications/page"));
    expect(t).toContain("@gab3");
    expect(t).toContain("tipped you 2 USDC");
    expect(t).not.toContain("Loading notifications");
  });
  it("uses the same list the bell keeps fresh", () => {
    expect(NOTIFICATIONS_KEY).toBe("/api/notifications");
  });
});

describe("post box", () => {
  it("shows photos and videos before upload, and other files by name", () => {
    expect(previewKind("image/png")).toBe("image");
    expect(previewKind("image/webp")).toBe("image");
    expect(previewKind("video/mp4")).toBe("video");
    expect(previewKind("application/pdf")).toBe("file");
    expect(previewKind("application/zip")).toBe("file");
    expect(previewKind("")).toBe("file");
    expect(MAX_FILES).toBe(4);
  });
  it("starts with nothing chosen and a Post button that never turns into a waiting state", async () => {
    const { Composer } = await import("@/components/app/Composer");
    const markup = await inApp(createElement(Composer, { onPosted: () => undefined }));
    expect(markup).not.toContain("data-composer-previews");
    expect(text(markup)).toContain("Post");
    expect(text(markup)).not.toContain("Posting");
  });
});

describe("new job form", () => {
  it("puts the currency choice right beside the budget amount", async () => {
    const markup = await html("@/app/(app)/jobs/new/page");
    // One currency control, named for screen readers, with both choices.
    expect(markup.match(/data-paid-in/g)).toHaveLength(1);
    expect(markup).toMatch(/role="radiogroup" aria-label="Paid in"/);
    // It is the very next thing after the budget box, inside the same row.
    expect(markup).toMatch(/<input[^>]*id="b"[^>]*\/><div role="radiogroup" aria-label="Paid in"/);
    const t = text(markup);
    expect(t).toContain("USDC");
    expect(t).toContain("XLM");
    // The old separate "Paid in" heading is gone: the control speaks for itself next to the amount.
    expect(markup).not.toMatch(/<legend[^>]*>Paid in<\/legend>/);
  });
});
