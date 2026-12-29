/**
 * The profile banner (2026-12-29):
 *  - a banner is cut to a wide strip and shrunk on the device before upload;
 *  - it is uploaded beside profile photos, under its owner's own folder, and nobody can point their banner at someone else's file;
 *  - a database that has not had migration 0014 yet still shows every profile and still saves name, bio and photo;
 *  - the banner is added, changed or removed in Edit profile, on your own profile only; the profile itself has no button for it.
 */
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BANNER, centreCrop, centreSquare, savedSize } from "@/lib/client/photo";

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const PIC = "https://files.test/avatars/" + ME + "/abc-banner.jpg";

type Op = [string, ...unknown[]];
type Call = { table: string; ops: Op[] };
const state = vi.hoisted(() => ({
  viewer: null as string | null,
  calls: [] as { table: string; ops: [string, ...unknown[]][] }[],
  signed: [] as { bucket: string; path: string }[],
  answer: (_c: { table: string; ops: [string, ...unknown[]][] }): { data: unknown; error: { message: string; code?: string } | null } => ({ data: null, error: null }),
}));
const has = (c: Call, method: string) => c.ops.some((o) => o[0] === method);
const arg = (c: Call, method: string) => c.ops.find((o) => o[0] === method)?.[1];
const updates = () => state.calls.filter((c) => c.table === "profiles" && has(c, "update"));

vi.mock("@/lib/server/auth", () => ({
  requireUser: async () => ({ profile: { id: "11111111-1111-4111-8111-111111111111" }, privyUserId: "p", wallet: null }),
  optionalUser: async () => (state.viewer ? { profile: { id: state.viewer }, privyUserId: "p", wallet: null } : null),
}));
vi.mock("@/lib/server/env", async (original) => ({ ...(await original<Record<string, unknown>>()), env: () => ({ STELLAR_NETWORK: "testnet" }) }));
vi.mock("@/lib/server/supabase", () => {
  const builder = (table: string) => {
    const call = { table, ops: [] as [string, ...unknown[]][] };
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "order", "limit", "insert", "update", "maybeSingle", "single"]) b[m] = (...a: unknown[]) => { call.ops.push([m, ...a]); return b; };
    b.then = (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => { state.calls.push(call); return Promise.resolve(state.answer(call)).then(ok, no); };
    return b;
  };
  class DbError extends Error { constructor(message: string, public code?: string) { super(message); } }
  return {
    PUBLIC_PROFILE_FIELDS: "id, username",
    DbError,
    must: <T,>(r: { data: T; error: { message: string; code?: string } | null }) => { if (r.error) throw new DbError(r.error.message, r.error.code); return r.data; },
    db: () => ({
      rpc: async () => ({ data: true, error: null }),
      from: builder,
      storage: { from: (bucket: string) => ({
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://files.test/${bucket}/${path}` } }),
        createSignedUploadUrl: async (path: string) => { state.signed.push({ bucket, path }); return { data: { token: "tok", signedUrl: `https://up.test/${path}` }, error: null }; },
      }) },
    }),
  };
});

const answers: Record<string, unknown> = {};
const me = { id: ME, username: "miken", display_name: "Miken", avatar_url: null, bio: "Building Senda.", follower_count: 12, following_count: 7, role: "user", created_at: "2026-11-01T00:00:00Z" };
vi.mock("swr", () => ({ default: (key: string | null) => ({ data: key ? answers[key] : undefined, error: undefined, mutate: () => undefined }), useSWRConfig: () => ({ mutate: () => undefined }) }));
vi.mock("swr/infinite", () => ({ default: () => ({ data: [{ items: [], next: null }], error: undefined, size: 1, setSize: () => undefined, mutate: () => undefined, isValidating: false }) }));
vi.mock("@/lib/client/session", () => ({ useSession: () => ({ api: async () => ({}), status: "ready", profile: me, wallet: null, supabaseToken: null, config: { network: "testnet" }, refresh: async () => undefined }) }));
vi.mock("next/navigation", () => ({ useParams: () => ({ username: "miken" }), useRouter: () => ({ push: () => undefined }), usePathname: () => "/u/miken" }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement("a", { href, ...rest }, children as never) }));
vi.mock("@/lib/client/useTx", () => ({ useTx: () => ({ run: () => undefined }) }));
vi.mock("@/lib/client/upload", () => ({ uploadFile: async () => ({}) }));

const send = (url: string, method: string, body?: unknown) => new NextRequest(`http://localhost:3000${url}`, body === undefined ? { method } : { method, body: JSON.stringify(body) });
async function read(res: Response) {
  const j = (await res.json()) as { data?: Record<string, unknown>; error?: { code?: string; message?: string } };
  return { status: res.status, data: j.data as Record<string, unknown>, error: j.error };
}
async function save(body: unknown) {
  const { PATCH } = await import("@/app/api/profile/route");
  return read(await PATCH(send("/api/profile", "PATCH", body), undefined as never));
}
async function askUpload(body: unknown) {
  const { POST } = await import("@/app/api/uploads/route");
  return read(await POST(send("/api/uploads", "POST", body), undefined as never));
}
async function profileOf(username = "miken") {
  const { GET } = await import("@/app/api/users/[username]/route");
  return read(await GET(send(`/api/users/${username}`, "GET"), { params: Promise.resolve({ username }) }));
}
const profilePage = async () => renderToStaticMarkup(createElement((await import("@/components/ui/Dialogs")).DialogProvider, null, createElement((await import("@/app/(app)/u/[username]/page")).default)));
const sheet = async (props: Record<string, unknown>) => renderToStaticMarkup(createElement((await import("@/components/app/EditProfile")).EditProfile, { onClose: () => undefined, onSaved: () => undefined, ...props } as never));
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

beforeEach(() => {
  state.viewer = null; state.calls.length = 0; state.signed.length = 0;
  state.answer = () => ({ data: null, error: null });
  for (const k of Object.keys(answers)) delete answers[k];
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("cutting a photo to a banner", () => {
  it("is three across for every one down, and small enough to load fast", () => {
    expect(BANNER.width).toBe(BANNER.height * 3);
    expect(BANNER.width * BANNER.height).toBeLessThanOrEqual(750_000);
  });
  it("keeps the middle strip of an ordinary phone photo", () => {
    // 4000 by 3000: full width, a strip 1333 tall from the middle.
    expect(centreCrop(4000, 3000, 3, 1)).toEqual({ x: 0, y: 833, width: 4000, height: 1333 });
    // An upright phone photo: still the full width.
    expect(centreCrop(3000, 4000, 3, 1)).toEqual({ x: 0, y: 1500, width: 3000, height: 1000 });
  });
  it("trims the sides of a picture that is wider than a banner", () => {
    expect(centreCrop(6000, 1000, 3, 1)).toEqual({ x: 1500, y: 0, width: 3000, height: 1000 });
  });
  it("leaves a picture that already has the banner shape whole", () => {
    expect(centreCrop(1500, 500, 3, 1)).toEqual({ x: 0, y: 0, width: 1500, height: 500 });
  });
  it("never cuts outside the picture", () => {
    for (const [w, h] of [[4000, 3000], [3000, 4000], [6000, 1000], [1, 1], [2, 7], [1501, 499], [333, 1000]]) {
      const c = centreCrop(w, h, 3, 1);
      expect(c.x).toBeGreaterThanOrEqual(0); expect(c.y).toBeGreaterThanOrEqual(0);
      expect(c.x + c.width).toBeLessThanOrEqual(w); expect(c.y + c.height).toBeLessThanOrEqual(h);
    }
  });
  it("gives nothing for a picture with no size", () => {
    expect(centreCrop(0, 500, 3, 1)).toEqual({ x: 0, y: 0, width: 0, height: 0 });
    expect(centreCrop(Number.NaN, 500, 3, 1).width).toBe(0);
  });
  it("cuts a square the same way the profile photo always was", () => {
    for (const [w, h] of [[4000, 3000], [3000, 4000], [512, 512], [7, 3]]) {
      const sq = centreSquare(w, h); const c = centreCrop(w, h, 1, 1);
      expect(c).toEqual({ x: sq.x, y: sq.y, width: sq.side, height: sq.side });
    }
  });
  it("shrinks a large strip to 1500 by 500 and never stretches a small one", () => {
    expect(savedSize({ width: 4000, height: 1333 }, BANNER)).toEqual({ width: 1500, height: 500 });
    expect(savedSize({ width: 1500, height: 500 }, BANNER)).toEqual({ width: 1500, height: 500 });
    expect(savedSize({ width: 900, height: 300 }, BANNER)).toEqual({ width: 900, height: 300 });
    expect(savedSize({ width: 3000, height: 3000 }, { width: 512, height: 512 })).toEqual({ width: 512, height: 512 });
  });
});

describe("uploading a banner", () => {
  it("goes beside profile photos, under the uploader's own folder", async () => {
    const r = await askUpload({ purpose: "banner", fileName: "banner.jpg", mime: "image/jpeg", size: 180_000 });
    expect(r.status).toBe(200);
    expect(state.signed).toHaveLength(1);
    expect(state.signed[0].bucket).toBe("avatars");
    expect(state.signed[0].path.startsWith(`${ME}/`)).toBe(true);
    expect(r.data.bannerPath).toBe(`avatars/${state.signed[0].path}`);
    expect(r.data.avatarPath).toBeUndefined();
  });
  it("still answers a profile photo the way it did", async () => {
    const r = await askUpload({ purpose: "avatar", fileName: "photo.jpg", mime: "image/jpeg", size: 40_000 });
    expect(r.data.avatarPath).toBe(`avatars/${state.signed[0].path}`);
    expect(r.data.bannerPath).toBeUndefined();
  });
  it("refuses a file over 2 MB or one that is not a plain picture", async () => {
    expect((await askUpload({ purpose: "banner", fileName: "b.jpg", mime: "image/jpeg", size: 2 * 1024 * 1024 + 1 })).status).toBe(422);
    expect((await askUpload({ purpose: "banner", fileName: "b.gif", mime: "image/gif", size: 1000 })).status).toBe(422);
    expect((await askUpload({ purpose: "banner", fileName: "b.svg", mime: "image/svg+xml", size: 1000 })).status).toBe(422);
    expect(state.signed).toHaveLength(0);
  });
});

describe("saving a banner on your profile", () => {
  const row = { id: ME, username: "miken" };
  beforeEach(() => { state.answer = () => ({ data: row, error: null }); });
  it("stores the public address of your own picture, and nothing else", async () => {
    const r = await save({ bannerPath: `avatars/${ME}/abc-banner.jpg` });
    expect(r.status).toBe(200);
    expect(updates()).toHaveLength(1);
    expect(arg(updates()[0], "update")).toEqual({ banner_url: PIC });
    expect(updates()[0].ops).toContainEqual(["eq", "id", ME]);
  });
  it("takes the banner off when asked to", async () => {
    await save({ bannerPath: null, bio: "hello" });
    expect(arg(updates()[0], "update")).toEqual({ bio: "hello", banner_url: null });
  });
  it("leaves the banner alone when a save does not mention it", async () => {
    await save({ displayName: "Miken", bio: "hello" });
    expect(arg(updates()[0], "update")).toEqual({ display_name: "Miken", bio: "hello" });
  });
  it("refuses a picture from someone else's folder, and anything that is not a picture path", async () => {
    expect((await save({ bannerPath: `avatars/${OTHER}/theirs.jpg` })).status).not.toBe(200);
    expect((await save({ bannerPath: "https://evil.test/x.jpg" })).status).toBe(422);
    expect((await save({ bannerPath: `avatars/${ME}/../../${OTHER}/x.jpg` })).status).toBe(422);
    expect((await save({ bannerPath: `public-media/${ME}/x.jpg` })).status).toBe(422);
    expect(updates()).toHaveLength(0);
  });
  it("says banners are not switched on when the database has not had the migration", async () => {
    state.answer = () => ({ data: null, error: { message: "Could not find the 'banner_url' column of 'profiles' in the schema cache", code: "PGRST204" } });
    const r = await save({ bannerPath: `avatars/${ME}/abc-banner.jpg` });
    expect(r.status).toBe(503);
    expect(r.error?.code).toBe("NOT_CONFIGURED");
    expect(r.error?.message).toBe("Banners are not switched on yet. Please try again later.");
  });
  it("does not blame the banner for another failure", async () => {
    state.answer = () => ({ data: null, error: { message: "connection reset" } });
    const r = await save({ bannerPath: `avatars/${ME}/abc-banner.jpg` });
    expect(r.status).toBe(500);
    expect(r.error?.code).not.toBe("NOT_CONFIGURED");
  });
});

describe("reading a profile", () => {
  const found = (banner: { data: unknown; error: { message: string; code?: string } | null }) => (c: Call) => {
    if (c.table === "profiles" && arg(c, "select") === "banner_url") return banner;
    if (c.table === "profiles") return { data: { id: ME, username: "miken" }, error: null };
    if (c.table === "linked_wallets") return { data: { address: "GABC" }, error: null };
    return { data: null, error: null };
  };
  it("carries the banner's address", async () => {
    state.answer = found({ data: { banner_url: PIC }, error: null });
    const r = await profileOf();
    expect(r.status).toBe(200);
    expect(r.data.banner).toBe(PIC);
    expect(r.data.wallet).toBe("GABC");
  });
  it("says null when the person has no banner", async () => {
    state.answer = found({ data: { banner_url: null }, error: null });
    const r = await profileOf();
    expect("banner" in r.data).toBe(true);
    expect(r.data.banner).toBeNull();
  });
  it("still shows the profile on a database without the migration, and leaves the banner out altogether", async () => {
    state.answer = found({ data: null, error: { message: "column profiles.banner_url does not exist", code: "42703" } });
    const r = await profileOf();
    expect(r.status).toBe(200);
    expect((r.data.profile as { username: string }).username).toBe("miken");
    expect(r.data.wallet).toBe("GABC");
    expect("banner" in r.data).toBe(false);
  });
  it("marks your own profile as yours and someone else's as not", async () => {
    state.answer = found({ data: { banner_url: null }, error: null });
    state.viewer = ME; expect((await profileOf()).data.isSelf).toBe(true);
    state.viewer = OTHER; expect((await profileOf()).data.isSelf).toBe(false);
    state.viewer = null; expect((await profileOf()).data.isSelf).toBe(false);
  });
  it("keeps the banner out of the fields every other list asks for", () => {
    // Those lists would all fail on a database without the migration if the banner were among them.
    const line = readFileSync("src/lib/server/supabase.ts", "utf8").split("\n").find((l) => l.includes("PUBLIC_PROFILE_FIELDS ="));
    expect(line).toBeDefined();
    expect(line).not.toContain("banner");
  });
});

describe("the banner on a profile", () => {
  const mine = { profile: me, wallet: null, following: false, isSelf: true };
  const theirs = { profile: { ...me, id: OTHER, username: "gab3", display_name: "Gab" }, wallet: null, following: false, isSelf: false };
  it("is not there at all while banners are not switched on", async () => {
    answers["/api/users/miken"] = mine;
    const markup = await profilePage();
    expect(markup).not.toContain("data-banner");
    expect(markup).not.toContain("data-change-banner");
    expect(text(markup)).not.toMatch(/banner/i);
    expect(text(markup)).toContain("Edit profile");
  });
  it("shows the plain strip on your own profile when you have none, with Edit profile as the way to add one", async () => {
    answers["/api/users/miken"] = { ...mine, banner: null };
    const markup = await profilePage();
    expect(markup).toContain("data-banner");
    expect(markup).not.toContain(PIC);
    expect(text(markup)).toContain("Edit profile");
    // No button on the strip and nothing on the profile that picks a file: that is all inside Edit profile.
    expect(markup).not.toContain("data-change-banner");
    expect(markup).not.toMatch(/type="file"/);
    expect(text(markup)).not.toMatch(/banner/i);
  });
  it("shows your banner, again with nothing to press on it", async () => {
    answers["/api/users/miken"] = { ...mine, banner: PIC };
    const markup = await profilePage();
    expect(markup).toContain(`<img src="${PIC}"`);
    expect(text(markup)).toContain("Edit profile");
    expect(markup).not.toContain("data-change-banner");
    expect(markup).not.toMatch(/type="file"/);
  });
  it("shows someone else's banner with no way to change it", async () => {
    answers["/api/users/miken"] = { ...theirs, banner: PIC };
    const markup = await profilePage();
    expect(markup).toContain(`<img src="${PIC}"`);
    expect(markup).not.toContain("data-change-banner");
    expect(markup).not.toMatch(/type="file"/);
    expect(text(markup)).not.toMatch(/banner/i);
  });
});

describe("the banner in the edit sheet", () => {
  it("is left out while banners are not switched on", async () => {
    const markup = await sheet({});
    expect(markup).not.toContain("data-edit-banner");
    expect(text(markup)).not.toMatch(/banner/i);
    expect(text(markup)).toContain("Add a photo");
  });
  it("offers Add a banner when there is none, with nothing to remove", async () => {
    const markup = await sheet({ banner: null });
    expect(markup).toContain("data-edit-banner");
    // The sheet is where pictures are picked: one for the banner, one for the photo.
    expect(markup.match(/type="file"/g)).toHaveLength(2);
    expect(text(markup)).toContain("Add a banner");
    expect(text(markup)).not.toContain("Remove banner");
  });
  it("shows the banner you have, with Change and Remove", async () => {
    const markup = await sheet({ banner: PIC });
    expect(markup).toContain(`<img src="${PIC}"`);
    expect(text(markup)).toContain("Change banner");
    expect(text(markup)).toContain("Remove banner");
  });
});
