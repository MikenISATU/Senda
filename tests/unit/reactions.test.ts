import { describe, expect, it } from "vitest";
import { countReactions, DEFAULT_REACTION, emojiOf, isReaction, nextReaction, REACTION_KEYS } from "@/lib/reactions";
import { badgeText } from "@/lib/client/notifications";
import { applyReaction } from "@/components/app/Reactions";
import { readFileSync } from "node:fs";

describe("reactions", () => {
  it("offers the same reactions the database accepts", () => {
    const sql = readFileSync("supabase/migrations/20261212000010_reactions.sql", "utf8");
    const allowed = [...sql.matchAll(/reaction in \(([^)]+)\)/g)].map((m) => m[1].split(",").map((x) => x.trim().replace(/'/g, "")));
    expect(allowed.length).toBe(2);
    for (const list of allowed) expect(list).toEqual([...REACTION_KEYS]);
    expect(DEFAULT_REACTION).toBe("love");
    expect(isReaction("fire")).toBe(true);
    expect(isReaction("angry")).toBe(false);
    expect(emojiOf("haha")).toBe("😂");
    expect(emojiOf("something else")).toBe("❤️");
  });

  it("a tap adds, the same tap takes it back, another tap swaps", () => {
    expect(nextReaction(null, "love")).toBe("love");
    expect(nextReaction("love", "love")).toBeNull();
    expect(nextReaction("love", "fire")).toBe("fire");
  });

  it("counts per reaction, most used first, and knows which one is yours", () => {
    const rows = [
      { reaction: "like", profile_id: "a" }, { reaction: "fire", profile_id: "b" }, { reaction: "fire", profile_id: "me" },
      { reaction: null, profile_id: "c" }, { reaction: "angry", profile_id: "d" },
    ];
    expect(countReactions(rows, "me")).toEqual([{ reaction: "fire", count: 2, mine: true }, { reaction: "like", count: 1, mine: false }]);
    expect(countReactions(rows, null).every((r) => !r.mine)).toBe(true);
    expect(countReactions([], "me")).toEqual([]);
  });

  it("updates the counts on screen the way the server will", () => {
    const start = [{ reaction: "like" as const, count: 2, mine: false }, { reaction: "wow" as const, count: 1, mine: true }];
    expect(applyReaction(start, "like")).toEqual([{ reaction: "like", count: 3, mine: true }]); // swap: wow drops to zero and disappears
    expect(applyReaction(start, "wow")).toEqual([{ reaction: "like", count: 2, mine: false }]); // take it back
    expect(applyReaction(undefined, "sad")).toEqual([{ reaction: "sad", count: 1, mine: true }]);
    expect(start[1]).toEqual({ reaction: "wow", count: 1, mine: true }); // the original list is not changed
  });
});

describe("the number on the notification bell", () => {
  it("shows nothing for zero, the number up to 99, then 99+", () => {
    expect(badgeText(0)).toBeNull();
    expect(badgeText(-2)).toBeNull();
    expect(badgeText(Number.NaN)).toBeNull();
    expect(badgeText(1)).toBe("1");
    expect(badgeText(99)).toBe("99");
    expect(badgeText(100)).toBe("99+");
  });
});
