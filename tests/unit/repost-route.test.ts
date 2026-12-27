/**
 * Sharing a post to your followers and taking the share back, against a stand-in database.
 * Taking a share back must only ever remove the caller's own share of that post.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Op = [string, ...unknown[]];
type Call = { table: string; ops: Op[] };
const state = vi.hoisted(() => ({
  me: "me",
  calls: [] as { table: string; ops: [string, ...unknown[]][] }[],
  answer: (_c: { table: string; ops: [string, ...unknown[]][] }): { data: unknown; error: { message: string } | null } => ({ data: null, error: null }),
}));
const has = (c: Call, m: string) => c.ops.some((o) => o[0] === m);
const arg = (c: Call, m: string) => c.ops.find((o) => o[0] === m)?.[1];
const eqs = (c: Call) => Object.fromEntries(c.ops.filter((o) => o[0] === "eq").map((o) => [o[1] as string, o[2]]));
const made = (table: string, m: string) => state.calls.filter((c) => c.table === table && has(c, m));

vi.mock("@/lib/server/auth", () => ({ requireUser: async () => ({ profile: { id: state.me }, privyUserId: "p", wallet: null }) }));
vi.mock("@/lib/server/env", async (original) => ({ ...(await original<Record<string, unknown>>()), env: () => ({ STELLAR_NETWORK: "testnet", NEXT_PUBLIC_APP_URL: "http://localhost:3000" }) }));
vi.mock("@/lib/server/supabase", () => {
  const builder = (table: string) => {
    const call = { table, ops: [] as [string, ...unknown[]][] };
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "order", "limit", "insert", "delete", "update", "maybeSingle", "single"]) b[m] = (...a: unknown[]) => { call.ops.push([m, ...a]); return b; };
    b.then = (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => { state.calls.push(call); return Promise.resolve(state.answer(call)).then(ok, no); };
    return b;
  };
  return { must: <T,>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data; }, db: () => ({ rpc: async () => ({ data: true, error: null }), from: builder }) };
});

async function call(method: "POST" | "DELETE", id: string) {
  const mod = await import("@/app/api/posts/[id]/repost/route");
  const res = await mod[method](new NextRequest(`http://localhost:3000/api/posts/${id}/repost`, { method, body: method === "POST" ? "{}" : undefined }), { params: Promise.resolve({ id }) });
  return { status: res.status, json: (await res.json()) as { data?: { id?: string; removed?: number }; error?: { message?: string; code?: string } } };
}

/** "first" is a post by gab. "share1" is alice's share of it. */
function world(mine: { id: string }[] = []) {
  state.answer = (c) => {
    if (c.table === "posts" && has(c, "insert")) return { data: { id: "new-share" }, error: null };
    if (c.table === "posts" && has(c, "delete")) return { data: mine, error: null };
    if (c.table === "posts" && eqs(c).id === "first") return { data: { id: "first", author_id: "gab", repost_of: null }, error: null };
    if (c.table === "posts" && eqs(c).id === "share1") return { data: { id: "share1", author_id: "alice", repost_of: "first" }, error: null };
    if (c.table === "posts" && eqs(c).repost_of) return { data: mine[0] ?? null, error: null };
    return { data: null, error: null };
  };
}
beforeEach(() => { state.me = "me"; state.calls = []; world(); });

describe("sharing a post to your followers", () => {
  it("shares it once and tells the author", async () => {
    const r = await call("POST", "first");
    expect(r.status).toBe(200);
    expect(arg(made("posts", "insert")[0], "insert")).toEqual({ author_id: "me", body: "", repost_of: "first" });
    expect(arg(made("notifications", "insert")[0], "insert")).toMatchObject({ profile_id: "gab", actor_id: "me", body: "reposted your post" });
  });

  it("lets the author share their own post, without telling them about themselves", async () => {
    state.me = "gab";
    expect((await call("POST", "first")).status).toBe(200);
    expect(arg(made("posts", "insert")[0], "insert")).toEqual({ author_id: "gab", body: "", repost_of: "first" });
    expect(made("notifications", "insert")).toEqual([]);
  });

  it("sharing someone's share shares the first post", async () => {
    await call("POST", "share1");
    expect((arg(made("posts", "insert")[0], "insert") as { repost_of: string }).repost_of).toBe("first");
  });

  it("refuses a second share of the same post, and a post that is not there", async () => {
    world([{ id: "mine" }]);
    const again = await call("POST", "first");
    expect(again.status).toBe(422);
    expect(again.json.error?.message).toBe("You already reposted this.");
    // The app knows this answer by its code and simply shows the post as shared.
    expect(again.json.error?.code).toBe("ALREADY_SHARED");
    expect(made("posts", "insert")).toEqual([]);
    expect((await call("POST", "nowhere")).status).toBe(404);
  });
});

describe("taking a share back", () => {
  it("removes only the caller's own share of that post", async () => {
    world([{ id: "mine" }]);
    const r = await call("DELETE", "first");
    expect(r.json.data).toEqual({ removed: 1 });
    const del = made("posts", "delete");
    expect(del).toHaveLength(1);
    // Both conditions are always there: whose share, and of which post. Never by the post's own id.
    expect(eqs(del[0])).toEqual({ author_id: "me", repost_of: "first" });
  });

  it("works from a share card too, and still points at the first post", async () => {
    world([{ id: "mine" }]);
    await call("DELETE", "share1");
    expect(eqs(made("posts", "delete")[0])).toEqual({ author_id: "me", repost_of: "first" });
  });

  it("is harmless when there is nothing to take back, and refuses a post that is not there", async () => {
    expect((await call("DELETE", "first")).json.data).toEqual({ removed: 0 });
    state.calls = [];
    expect((await call("DELETE", "nowhere")).status).toBe(404);
    expect(made("posts", "delete")).toEqual([]);
  });
});
