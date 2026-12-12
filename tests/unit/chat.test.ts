import { describe, expect, it } from "vitest";
import { newestFromOthers, seenByOthers, typingLabel, typingNow, TYPING_SHOWN_FOR_MS } from "@/lib/chat";

describe("chat: seen", () => {
  const sent = "2026-12-12T09:00:00.000Z";
  it("a message is seen once the other person has opened the chat after it was sent", () => {
    expect(seenByOthers(sent, [{ profile_id: "b", last_read_at: "2026-12-12T09:00:05.000Z" }])).toBe(true);
    expect(seenByOthers(sent, [{ profile_id: "b", last_read_at: sent }])).toBe(true);
    expect(seenByOthers(sent, [{ profile_id: "b", last_read_at: "2026-12-12T08:59:59.000Z" }])).toBe(false);
    expect(seenByOthers(sent, [{ profile_id: "b", last_read_at: null }])).toBe(false);
  });
  it("in a chat with several people, everyone else has to have opened it", () => {
    const later = "2026-12-12T09:10:00.000Z";
    expect(seenByOthers(sent, [{ profile_id: "b", last_read_at: later }, { profile_id: "c", last_read_at: later }])).toBe(true);
    expect(seenByOthers(sent, [{ profile_id: "b", last_read_at: later }, { profile_id: "c", last_read_at: null }])).toBe(false);
  });
  it("nothing is seen when there is nobody else, no read times, or a broken date", () => {
    expect(seenByOthers(sent, [])).toBe(false);
    expect(seenByOthers(sent, undefined)).toBe(false);
    expect(seenByOthers("not a date", [{ profile_id: "b", last_read_at: "2026-12-12T09:10:00.000Z" }])).toBe(false);
  });
  it("finds the newest message from someone else", () => {
    const msgs = [
      { sender_id: "a", created_at: "2026-12-12T09:00:00Z" }, { sender_id: "b", created_at: "2026-12-12T09:01:00Z" },
      { sender_id: null, created_at: "2026-12-12T09:02:00Z" }, { sender_id: "a", created_at: "2026-12-12T09:03:00Z" },
    ];
    expect(newestFromOthers(msgs, "a")).toBe("2026-12-12T09:01:00Z");
    expect(newestFromOthers(msgs, "b")).toBe("2026-12-12T09:03:00Z");
    expect(newestFromOthers([{ sender_id: "a", created_at: "2026-12-12T09:00:00Z" }], "a")).toBeNull();
  });
});

describe("chat: typing", () => {
  it("shows a person while their signals keep coming and drops them soon after they stop", () => {
    const now = 1_000_000;
    expect(typingNow({ b: now - 1000 }, now)).toEqual(["b"]);
    expect(typingNow({ b: now - TYPING_SHOWN_FOR_MS + 1 }, now)).toEqual(["b"]);
    expect(typingNow({ b: now - TYPING_SHOWN_FOR_MS }, now)).toEqual([]);
    expect(typingNow({ b: now - 500, c: now - 60_000 }, now)).toEqual(["b"]);
    expect(typingNow({}, now)).toEqual([]);
  });
  it("words it plainly", () => {
    expect(typingLabel(["ana"])).toBe("@ana is typing");
    expect(typingLabel(["ana", "ben"])).toBe("@ana and @ben are typing");
    expect(typingLabel(["ana", "ben", "cy"])).toBe("Several people are typing");
    expect(typingLabel([null])).toBe("Someone is typing");
    expect(typingLabel([])).toBe("");
  });
});
