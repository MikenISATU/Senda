import { describe, expect, it } from "vitest";
import { hasExtras, reactionSummary, toThreads, type CommentRow } from "@/lib/comments";

const c = (id: string, parent_id?: string | null): CommentRow => ({ id, body: id, created_at: "2026-12-27T10:00:00.000Z", author: { username: "u", avatar_url: null }, ...(parent_id === undefined ? {} : { parent_id }) });
const shape = (list: CommentRow[]) => toThreads(list).map((t) => [t.top.id, ...t.replies.map((r) => r.id)]);

describe("comments: replies sit under the comment they answer", () => {
  it("keeps the order and puts each reply under its comment", () => {
    expect(shape([c("a", null), c("b", null), c("a1", "a"), c("c", null), c("a2", "a"), c("b1", "b")])).toEqual([["a", "a1", "a2"], ["b", "b1"], ["c"]]);
  });

  it("shows a reply as a comment of its own when the comment it answered is not in the list", () => {
    expect(shape([c("a", null), c("lost", "gone")])).toEqual([["a"], ["lost"]]);
  });

  it("works as a plain list when the database has no replies yet", () => {
    const old = [c("a"), c("b")];
    expect(shape(old)).toEqual([["a"], ["b"]]);
    expect(old.some(hasExtras)).toBe(false);
    expect(hasExtras(c("a", null))).toBe(true);
  });
});

describe("comments: the one reaction button", () => {
  it("adds up every reaction, knows which one is mine, and lists up to three others", () => {
    const s = reactionSummary([{ reaction: "love", count: 3, mine: false }, { reaction: "haha", count: 2, mine: true }, { reaction: "wow", count: 1, mine: false }, { reaction: "sad", count: 1, mine: false }, { reaction: "fire", count: 1, mine: false }]);
    expect(s).toEqual({ mine: "haha", count: 8, others: ["love", "wow", "sad"] });
  });
  it("is empty for a comment nobody has reacted to", () => {
    expect(reactionSummary(undefined)).toEqual({ mine: null, count: 0, others: [] });
  });
});
