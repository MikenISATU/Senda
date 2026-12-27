/**
 * The comment routes, run against a stand-in database.
 * What matters most: commenting must keep working on a database that has not had migration 0013 yet,
 * a reply can only go under a comment on the same post, and threads stay one level deep.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const POST_ID = "00000000-0000-4000-8000-0000000000a1";
const OTHER_POST = "00000000-0000-4000-8000-0000000000a2";
const TOP = "00000000-0000-4000-8000-0000000000c1";
const REPLY = "00000000-0000-4000-8000-0000000000c2";

type Op = [string, ...unknown[]];
type Call = { table: string; ops: Op[] };
const state = vi.hoisted(() => ({
  me: "me",
  calls: [] as { table: string; ops: [string, ...unknown[]][] }[],
  // Work the routes finish after answering (telling people). The helpers below wait for it before looking.
  later: [] as Promise<unknown>[],
  answer: (_c: { table: string; ops: [string, ...unknown[]][] }): { data: unknown; error: { message: string } | null } => ({ data: null, error: null }),
}));
const has = (c: Call, method: string) => c.ops.some((o) => o[0] === method);
const arg = (c: Call, method: string) => c.ops.find((o) => o[0] === method)?.[1];
const eq = (c: Call, col: string) => c.ops.find((o) => o[0] === "eq" && o[1] === col)?.[2];
const made = (table: string, method: string) => state.calls.filter((c) => c.table === table && has(c, method));

vi.mock("next/server", async (original) => ({ ...(await original<Record<string, unknown>>()), after: (fn: () => unknown) => { state.later.push(Promise.resolve(fn())); } }));
vi.mock("@/lib/server/auth", () => ({
  requireUser: async () => ({ profile: { id: state.me }, privyUserId: "p", wallet: null }),
  optionalUser: async () => ({ profile: { id: state.me }, privyUserId: "p", wallet: null }),
}));
vi.mock("@/lib/server/env", async (original) => ({ ...(await original<Record<string, unknown>>()), env: () => ({ STELLAR_NETWORK: "testnet", NEXT_PUBLIC_APP_URL: "http://localhost:3000" }) }));
vi.mock("@/lib/server/supabase", () => {
  const builder = (table: string) => {
    const call = { table, ops: [] as [string, ...unknown[]][] };
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "gte", "not", "is", "in", "or", "order", "limit", "insert", "upsert", "update", "maybeSingle", "single"]) b[m] = (...a: unknown[]) => { call.ops.push([m, ...a]); return b; };
    b.then = (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => { state.calls.push(call); return Promise.resolve(state.answer(call)).then(ok, no); };
    return b;
  };
  return {
    PUBLIC_PROFILE_FIELDS: "id, username",
    must: <T,>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data; },
    db: () => ({ rpc: async () => ({ data: true, error: null }), from: builder }),
  };
});

const req = (url: string, body?: unknown) => new NextRequest(`http://localhost:3000${url}`, body === undefined ? undefined : { method: "POST", body: JSON.stringify(body) });
async function comments(method: "GET" | "POST", body?: unknown, post = POST_ID) {
  const mod = await import("@/app/api/posts/[id]/comments/route");
  const res = await mod[method](req(`/api/posts/${post}/comments`, body), { params: Promise.resolve({ id: post }) });
  await Promise.all(state.later.splice(0));
  const j = (await res.json()) as { data?: unknown; error?: { code?: string; message?: string } };
  return { status: res.status, data: j.data as never, error: j.error };
}
async function reactTo(commentId: string, reaction: string, post = POST_ID) {
  const { POST } = await import("@/app/api/posts/[id]/comments/[commentId]/reactions/route");
  const res = await POST(req(`/api/posts/${post}/comments/${commentId}/reactions`, { reaction }), { params: Promise.resolve({ id: post, commentId }) });
  await Promise.all(state.later.splice(0));
  const j = (await res.json()) as { data?: { reaction: string | null }; error?: { code?: string } };
  return { status: res.status, data: j.data, error: j.error };
}

/** A database where the post is by "author" and holds one comment by "alice" with one reply by "bob". */
function withThread(extra?: (c: Call) => { data: unknown; error: { message: string } | null } | undefined) {
  state.answer = (c) => {
    const special = extra?.(c);
    if (special) return special;
    if (c.table === "posts") return { data: { author_id: "author" }, error: null };
    if (c.table === "comments" && has(c, "insert")) return { data: { id: "new", body: (arg(c, "insert") as { body: string }).body, created_at: "now", ...("parent_id" in (arg(c, "insert") as object) ? { parent_id: (arg(c, "insert") as { parent_id: string }).parent_id } : {}) }, error: null };
    if (c.table === "comments" && eq(c, "id") === TOP) return { data: { id: TOP, post_id: POST_ID, author_id: "alice", parent_id: null, status: "active" }, error: null };
    if (c.table === "comments" && eq(c, "id") === REPLY) return { data: { id: REPLY, post_id: POST_ID, author_id: "bob", parent_id: TOP, status: "active" }, error: null };
    return { data: null, error: null };
  };
}
const c0 = (c: Call) => c.ops.find((o) => o[0] === "in")?.[2];
const told = () => made("notifications", "insert").flatMap((c) => [arg(c, "insert")].flat() as { profile_id: string; body: string }[]).map((n) => `${n.profile_id}: ${n.body}`);

beforeEach(() => { state.me = "me"; state.calls = []; state.later = []; withThread(); });

describe("reading comments", () => {
  it("still loads them, the old way, on a database without replies yet", async () => {
    state.answer = (c) => {
      if (c.table === "comment_reactions") return { data: null, error: { message: "relation does not exist" } };
      if (c.table === "comments" && String(arg(c, "select")).includes("parent_id")) return { data: null, error: { message: "column comments.parent_id does not exist" } };
      if (c.table === "comments") return { data: [{ id: "a", body: "hi", created_at: "t", author: { username: "alice" } }], error: null };
      return { data: null, error: null };
    };
    const r = await comments("GET");
    expect(r.status).toBe(200);
    expect(r.data).toEqual([{ id: "a", body: "hi", created_at: "t", author: { username: "alice" } }]);
  });

  it("gives each comment its reactions, with the viewer's own marked", async () => {
    state.answer = (c) => {
      if (c.table === "comment_reactions") return { data: [{ comment_id: "a", profile_id: "me", reaction: "haha" }, { comment_id: "a", profile_id: "x", reaction: "haha" }, { comment_id: "b", profile_id: "x", reaction: "love" }], error: null };
      if (c.table === "comments") return { data: [{ id: "a", body: "hi", created_at: "t", parent_id: null }, { id: "b", body: "yo", created_at: "t", parent_id: "a" }], error: null };
      return { data: null, error: null };
    };
    const r = await comments("GET");
    expect(r.data).toEqual([
      { id: "a", body: "hi", created_at: "t", parent_id: null, reactions: [{ reaction: "haha", count: 2, mine: true }] },
      { id: "b", body: "yo", created_at: "t", parent_id: "a", reactions: [{ reaction: "love", count: 1, mine: false }] },
    ]);
  });
});

describe("writing a comment or a reply", () => {
  it("saves a plain comment exactly as before, so it works with or without the new migration", async () => {
    const r = await comments("POST", { body: " hello " });
    expect(r.status).toBe(200);
    const saved = arg(made("comments", "insert")[0], "insert");
    expect(saved).toEqual({ post_id: POST_ID, author_id: "me", body: "hello" });
    expect(told()).toEqual(["author: commented on your post"]);
  });

  it("puts a reply under the comment it answers and tells that comment's writer", async () => {
    const r = await comments("POST", { body: "agree", parentId: TOP });
    expect(r.status).toBe(200);
    expect(arg(made("comments", "insert")[0], "insert")).toEqual({ post_id: POST_ID, author_id: "me", body: "agree", parent_id: TOP });
    expect(told().sort()).toEqual(["alice: replied to your comment", "author: commented on your post"]);
  });

  it("keeps a reply to a reply under the same first comment", async () => {
    await comments("POST", { body: "@bob yes", parentId: REPLY });
    expect((arg(made("comments", "insert")[0], "insert") as { parent_id: string }).parent_id).toBe(TOP);
    expect(told()).toContain("bob: replied to your comment");
  });

  it("tells nobody twice, and never tells the writer about their own reply", async () => {
    state.me = "alice";
    withThread((c) => (c.table === "posts" ? { data: { author_id: "alice" }, error: null } : undefined));
    await comments("POST", { body: "more", parentId: TOP });
    expect(told()).toEqual([]);
    state.calls = []; state.me = "me";
    withThread((c) => (c.table === "posts" ? { data: { author_id: "alice" }, error: null } : undefined));
    await comments("POST", { body: "nice", parentId: TOP });
    expect(told()).toEqual(["alice: replied to your comment"]);
  });

  it("refuses a reply to a comment on another post, or to one that is gone", async () => {
    withThread((c) => (c.table === "comments" && eq(c, "id") === TOP ? { data: { id: TOP, post_id: OTHER_POST, author_id: "alice", parent_id: null, status: "active" }, error: null } : undefined));
    expect((await comments("POST", { body: "x", parentId: TOP })).status).toBe(404);
    withThread((c) => (c.table === "comments" && eq(c, "id") === TOP ? { data: { id: TOP, post_id: POST_ID, author_id: "alice", parent_id: null, status: "removed" }, error: null } : undefined));
    expect((await comments("POST", { body: "y", parentId: TOP })).status).toBe(404);
    withThread((c) => (c.table === "comments" && eq(c, "id") === TOP ? { data: null, error: null } : undefined));
    expect((await comments("POST", { body: "z", parentId: TOP })).status).toBe(404);
    expect(made("comments", "insert")).toEqual([]);
  });

  it("says replies are not switched on when the database has not had the migration, and saves nothing", async () => {
    withThread((c) => (c.table === "comments" && eq(c, "id") === TOP ? { data: null, error: { message: "column comments.parent_id does not exist" } } : undefined));
    const r = await comments("POST", { body: "x", parentId: TOP });
    expect(r.status).toBe(503);
    expect(r.error?.code).toBe("NOT_CONFIGURED");
    expect(made("comments", "insert")).toEqual([]);
  });

  it("refuses a parent id that is not an id", async () => {
    expect((await comments("POST", { body: "x", parentId: "1; drop table comments" })).status).toBe(422);
    expect(state.calls).toEqual([]);
  });
});

describe("who is told about a comment", () => {
  /** The thread under TOP holds alice (first comment), then bob and zed. Usernames resolve to an id of the same name. */
  const people = (c: Call) => {
    if (c.table === "profiles") return { data: ((arg(c, "in") === "username" ? c.ops.find((o) => o[0] === "in")?.[2] : []) as string[]).filter((n) => n !== "ghost").map((n) => ({ id: n })), error: null };
    if (c.table === "comments" && has(c, "or")) return { data: [{ author_id: "alice" }, { author_id: "bob" }, { author_id: "zed" }, { author_id: "bob" }], error: null };
    return undefined;
  };

  it("tells everyone in the thread about a new reply, each once", async () => {
    withThread(people);
    await comments("POST", { body: "good point", parentId: REPLY });
    expect(told().sort()).toEqual(["alice: replied in a thread you are in", "author: commented on your post", "bob: replied to your comment", "zed: replied in a thread you are in"]);
    // Only this thread is looked at: the first comment and the replies under it.
    expect(arg(made("comments", "or")[0], "or")).toBe(`id.eq.${TOP},parent_id.eq.${TOP}`);
  });

  it("tells the people tagged with @username, in a comment or a reply", async () => {
    withThread(people);
    await comments("POST", { body: "@Carol and @dave should see this. Not an address: me@carol.com" });
    expect(told().sort()).toEqual(["author: commented on your post", "carol: mentioned you in a comment", "dave: mentioned you in a comment"]);
    expect(made("notifications", "insert").flatMap((c) => arg(c, "insert") as { type: string }[]).map((n) => n.type).sort()).toEqual(["comment", "mention", "mention"]);
    // A plain comment starts no thread lookup.
    expect(made("comments", "or")).toEqual([]);
  });

  it("gives each person the reason that concerns them most, and never tells the writer", async () => {
    withThread(people);
    // bob is answered, tagged and in the thread: one notice. The writer tags themself: none. A name nobody has: none.
    await comments("POST", { body: "@bob @me @ghost @zed yes", parentId: REPLY });
    expect(told().sort()).toEqual(["alice: replied in a thread you are in", "author: commented on your post", "bob: replied to your comment", "zed: mentioned you in a comment"]);
  });

  it("looks up tagged names without ever building a filter out of the comment's words", async () => {
    withThread(people);
    await comments("POST", { body: "@bob,id.eq.x) or (1 hello" });
    const lookup = made("profiles", "in")[0];
    expect(c0(lookup)).toEqual(["bob"]);
    expect(made("comments", "or")).toEqual([]);
  });
});

describe("reacting to a comment", () => {
  const onComment = (existing: { reaction: string | null } | null, error: { message: string } | null = null) => (c: Call) => {
    if (c.table === "comment_reactions" && has(c, "upsert")) return { data: null, error: null };
    if (c.table === "comment_reactions") return { data: existing, error };
    if (c.table === "comments") return eq(c, "post_id") === POST_ID && eq(c, "id") === TOP ? { data: { id: TOP, author_id: "alice" }, error: null } : { data: null, error: null };
    return undefined;
  };

  it("saves a first reaction and tells the comment's writer once", async () => {
    withThread(onComment(null));
    const r = await reactTo(TOP, "haha");
    expect(r.data).toEqual({ reaction: "haha" });
    expect(arg(made("comment_reactions", "upsert")[0], "upsert")).toMatchObject({ comment_id: TOP, profile_id: "me", post_id: POST_ID, reaction: "haha" });
    expect(told()).toEqual(["alice: reacted 😂 to your comment"]);
  });

  it("takes the same reaction back, swaps a different one, and does not tell the writer again", async () => {
    withThread(onComment({ reaction: "haha" }));
    expect((await reactTo(TOP, "haha")).data).toEqual({ reaction: null });
    expect((await reactTo(TOP, "love")).data).toEqual({ reaction: "love" });
    withThread(onComment({ reaction: null }));
    expect((await reactTo(TOP, "love")).data).toEqual({ reaction: "love" });
    expect(told()).toEqual([]);
  });

  it("refuses a comment that is not on that post, and a reaction that is not on the list", async () => {
    withThread(onComment(null));
    expect((await reactTo(TOP, "love", OTHER_POST)).status).toBe(404);
    expect((await reactTo(TOP, "angry")).status).toBe(422);
    expect(made("comment_reactions", "upsert")).toEqual([]);
  });

  it("says reactions are not switched on when the database has not had the migration", async () => {
    withThread(onComment(null, { message: "relation comment_reactions does not exist" }));
    const r = await reactTo(TOP, "love");
    expect(r.status).toBe(503);
    expect(made("comment_reactions", "upsert")).toEqual([]);
  });
});
