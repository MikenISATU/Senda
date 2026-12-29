/**
 * Three things from 2026-12-29:
 *  - coming back to the feed lands on the same place (the rules; the scrolling itself is checked in a browser);
 *  - your own profile offers Edit profile, the one way to change it, and nobody else's does;
 *  - a profile photo is cut to a centred square before upload.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { goesToTop, HOLD_FRAMES, KEEP_MS, keepTrying, RESTORE_FRAMES, restoreTo } from "@/lib/scroll-memory";

const answers: Record<string, unknown> = {};
const me = { id: "me", username: "miken", display_name: "Miken", avatar_url: null, bio: "Building Senda.", follower_count: 12, following_count: 7, role: "user", created_at: "2026-11-01T00:00:00Z" };
vi.mock("swr", () => ({ default: (key: string | null) => ({ data: key ? answers[key] : undefined, error: undefined, mutate: () => undefined }), useSWRConfig: () => ({ mutate: () => undefined }) }));
vi.mock("swr/infinite", () => ({ default: () => ({ data: [{ items: [], next: null }], error: undefined, size: 1, setSize: () => undefined, mutate: () => undefined, isValidating: false }) }));
vi.mock("@/lib/client/session", () => ({ useSession: () => ({ api: async () => ({}), status: "ready", profile: me, wallet: "GD3SXKJ6EW5PEZZUBHVXHFUJS3RQLQ7UE4XBVQUESDWB3LNWYFVQ4DOA", supabaseToken: null, config: { network: "testnet" }, refresh: async () => undefined }) }));
vi.mock("next/navigation", () => ({ useParams: () => ({ username: "miken" }), useRouter: () => ({ push: () => undefined }), usePathname: () => "/u/miken" }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement("a", { href, ...rest }, children as never) }));
vi.mock("@/lib/client/useTx", () => ({ useTx: () => ({ run: () => undefined }) }));
vi.mock("@/lib/client/upload", () => ({ uploadFile: async () => ({ avatarPath: "avatars/x/y.jpg" }) }));

const profilePage = async () => renderToStaticMarkup(createElement((await import("@/components/ui/Dialogs")).DialogProvider, null, createElement((await import("@/app/(app)/u/[username]/page")).default)));
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

beforeEach(() => { for (const k of Object.keys(answers)) delete answers[k]; });

describe("returning to a list after leaving it", () => {
  const now = 1_000_000_000;
  const place = { y: 1840, at: now - 20_000 };
  it("goes back to the remembered place", () => {
    expect(restoreTo(place, now, false)).toBe(1840);
    expect(restoreTo({ y: 1840.6, at: now }, now, false)).toBe(1841);
    expect(restoreTo({ y: 1840, at: now - KEEP_MS }, now, false)).toBe(1840);
  });
  it("opens at the top again after half an hour away", () => {
    expect(KEEP_MS).toBe(30 * 60_000);
    expect(restoreTo({ y: 1840, at: now - KEEP_MS - 1 }, now, false)).toBeNull();
  });
  it("lets the Post button win: the feed opens at the post box, not at the old place", () => {
    expect(restoreTo(place, now, true)).toBeNull();
  });
  it("has nothing to do when the list was never scrolled or nothing is remembered", () => {
    expect(restoreTo(undefined, now, false)).toBeNull();
    expect(restoreTo({ y: 0, at: now }, now, false)).toBeNull();
    expect(restoreTo({ y: Number.NaN, at: now }, now, false)).toBeNull();
  });
  it("ignores a clock that runs backwards", () => {
    expect(restoreTo({ y: 1840, at: now + 5 }, now, false)).toBeNull();
  });
  it("keeps going while the page is still growing, or has not held its place yet", () => {
    expect(keepTrying(900, 1840, 1, 0)).toBe(true);
    // Reached, but only just: the page change scrolls to the top once more, so it must hold a few frames.
    expect(keepTrying(1840, 1840, 1, 1)).toBe(true);
    expect(keepTrying(1840, 1840, 5, HOLD_FRAMES)).toBe(false);
    // Gives up after about a second and a half, reached or not.
    expect(keepTrying(900, 1840, RESTORE_FRAMES, 0)).toBe(false);
    expect(RESTORE_FRAMES).toBeLessThanOrEqual(120);
  });
});

describe("tapping the menu button of the page you are on", () => {
  it("goes to the top of that page", () => {
    expect(goesToTop("/home", "/home")).toBe(true);
    expect(goesToTop("/wallet", "/wallet")).toBe(true);
  });
  it("does nothing special from another page, or for the Post button", () => {
    expect(goesToTop("/p/123", "/home")).toBe(false);
    expect(goesToTop("/jobs/9", "/jobs")).toBe(false);
    expect(goesToTop("/home", "/home#compose")).toBe(false);
  });
});

describe("your own profile", () => {
  it("offers Edit profile, and no second button on the photo", async () => {
    answers["/api/users/miken"] = { profile: me, wallet: null, following: false, isSelf: true };
    const markup = await profilePage();
    expect(text(markup)).toContain("Edit profile");
    // The photo is changed inside Edit profile. Nothing on the profile itself picks a file.
    expect(markup).not.toMatch(/data-change-photo/);
    expect(markup).not.toMatch(/type="file"/);
    expect(text(markup)).not.toContain("Change photo");
    // No Follow or Tip on yourself.
    expect(text(markup)).not.toMatch(/\bFollow\b/);
    expect(text(markup)).not.toMatch(/\bTip\b/);
  });
  it("keeps the edit sheet closed until asked for", async () => {
    answers["/api/users/miken"] = { profile: me, wallet: null, following: false, isSelf: true };
    expect(await profilePage()).not.toContain("data-edit-profile");
  });
});

describe("someone else's profile", () => {
  it("has no way to edit it or change its photo", async () => {
    answers["/api/users/miken"] = { profile: { ...me, id: "gab", username: "gab3", display_name: "Gab" }, wallet: null, following: false, isSelf: false };
    const markup = await profilePage();
    expect(text(markup)).not.toContain("Edit profile");
    expect(markup).not.toMatch(/data-change-photo/);
    expect(markup).not.toMatch(/type="file"/);
    expect(text(markup)).toMatch(/\bFollow\b/);
  });
});

describe("the edit sheet", () => {
  it("starts from what the profile says now and saves nothing by itself", async () => {
    const { EditProfile } = await import("@/components/app/EditProfile");
    const markup = renderToStaticMarkup(createElement(EditProfile, { onClose: () => undefined, onSaved: () => undefined }));
    expect(markup).toContain('value="Miken"');
    expect(markup).toContain("Building Senda.");
    expect(text(markup)).toContain("15 / 280");
    expect(text(markup)).toContain("Add a photo");
    expect(text(markup)).toContain("Save");
    expect(text(markup)).toContain("Cancel");
  });
});

describe("profile photo crop", () => {
  it("keeps the middle square of a wide, a tall and a square picture", async () => {
    const { centreSquare, AVATAR_PX } = await import("@/lib/client/photo");
    expect(centreSquare(4000, 3000)).toEqual({ x: 500, y: 0, side: 3000 });
    expect(centreSquare(3000, 4000)).toEqual({ x: 0, y: 500, side: 3000 });
    expect(centreSquare(512, 512)).toEqual({ x: 0, y: 0, side: 512 });
    expect(centreSquare(0, 100).side).toBe(0);
    expect(AVATAR_PX).toBe(512);
  });
});
