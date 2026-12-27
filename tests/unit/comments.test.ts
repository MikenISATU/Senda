import { describe, expect, it } from "vitest";
import { commentNotices, hasExtras, MENTION_LIMIT, mentionsIn, reactionSummary, THREAD_NOTICE_LIMIT, toThreads, type CommentRow } from "@/lib/comments";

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

describe("comments: tagging people with @username", () => {
  it("finds each tagged name once, in order, whatever the letter case", () => {
    expect(mentionsIn("Thanks @Gab3, and @alicia! (@gab3 again) @ryan_c.")).toEqual(["gab3", "alicia", "ryan_c"]);
    expect(mentionsIn("@miken")).toEqual(["miken"]);
  });
  it("does not read an email address, a too-short name or a doubled @ as a tag", () => {
    expect(mentionsIn("write to sendastellar@gmail.com or me.name@site.org")).toEqual([]);
    expect(mentionsIn("@ab is too short, @@gab3 is not a tag, and neither is a lone @")).toEqual([]);
    // A name longer than 20 characters is not a username, so nothing is tagged.
    expect(mentionsIn("@aaaaaaaaaaaaaaaaaaaaaaaaa")).toEqual([]);
  });
  it("stops at the limit, so one comment cannot ping a crowd", () => {
    const many = Array.from({ length: 30 }, (_, i) => `@user_${i}`).join(" ");
    expect(mentionsIn(many)).toHaveLength(MENTION_LIMIT);
  });
});

describe("comments: who is told", () => {
  it("tells the person answered, the people tagged, the rest of the thread and the post's author, each once", () => {
    expect(commentNotices({ writer: "me", postAuthor: "author", answered: "bob", tagged: ["carol", "bob"], thread: ["alice", "bob", "zed", "carol", "me"] })).toEqual([
      { profile_id: "bob", type: "comment", body: "replied to your comment" },
      { profile_id: "carol", type: "mention", body: "mentioned you in a comment" },
      { profile_id: "zed", type: "comment", body: "replied in a thread you are in" },
      { profile_id: "alice", type: "comment", body: "replied in a thread you are in" },
      { profile_id: "author", type: "comment", body: "commented on your post" },
    ]);
  });
  it("never tells the writer, even when they are the author, tagged and in the thread", () => {
    expect(commentNotices({ writer: "me", postAuthor: "me", answered: "me", tagged: ["me"], thread: ["me", "me"] })).toEqual([]);
  });
  it("a plain comment tells only the post's author", () => {
    expect(commentNotices({ writer: "me", postAuthor: "author" })).toEqual([{ profile_id: "author", type: "comment", body: "commented on your post" }]);
  });
  it("in a very long thread, tells only the most recent people", () => {
    const thread = Array.from({ length: 60 }, (_, i) => `p${i}`);
    const told = commentNotices({ writer: "me", postAuthor: "me", thread }).map((n) => n.profile_id);
    expect(told).toHaveLength(THREAD_NOTICE_LIMIT);
    expect(told[0]).toBe("p59");
    expect(told).not.toContain("p0");
  });
});
