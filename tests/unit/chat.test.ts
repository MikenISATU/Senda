import { describe, expect, it } from "vitest";
import { keepUnsent, newestFromOthers, seenByOthers, typingLabel, typingNow, TYPING_SHOWN_FOR_MS } from "@/lib/chat";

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

describe("chat: a message is shown the moment it is sent", () => {
  const m = (id: string, sender_id: string, body: string) => ({ id, sender_id, body });
  const waiting = (id: string, body: string, after: string | null) => ({ id, sender_id: "me", body, sending: true, after });
  const fresh = [m("1", "them", "hi"), m("2", "me", "hello")];

  it("a fresh list is used as it is when nothing is on its way", () => {
    expect(keepUnsent(fresh, fresh, "me")).toEqual(fresh);
    expect(keepUnsent(fresh, undefined, "me")).toEqual(fresh);
  });

  it("a message still on its way stays at the end of a fresh list", () => {
    const out = waiting("sending-a", "on my way", "2");
    expect(keepUnsent(fresh, [...fresh, out], "me")).toEqual([...fresh, out]);
  });

  it("it is dropped once the fresh list has it, so it never shows twice", () => {
    const out = waiting("sending-a", "on my way", "2");
    const landed = [...fresh, m("3", "me", "on my way")];
    expect(keepUnsent(landed, [...fresh, out], "me")).toEqual(landed);
  });

  it("an older message with the same words does not count as the new one", () => {
    // "hello" was already sent (id 2). Sending "hello" again must stay on screen until the second one arrives.
    const again = waiting("sending-b", "hello", "2");
    expect(keepUnsent(fresh, [...fresh, again], "me")).toEqual([...fresh, again]);
    const landed = [...fresh, m("3", "me", "hello")];
    expect(keepUnsent(landed, [...fresh, again], "me")).toEqual(landed);
  });

  it("the same words from someone else do not count either", () => {
    const out = waiting("sending-a", "ok", "2");
    const theirs = [...fresh, m("3", "them", "ok")];
    expect(keepUnsent(theirs, [...fresh, out], "me")).toEqual([...theirs, out]);
  });

  it("two messages with the same words are matched one to one", () => {
    const one = waiting("sending-a", "ok", "2"), two = waiting("sending-b", "ok", "2");
    const oneLanded = [...fresh, m("3", "me", "ok")];
    expect(keepUnsent(oneLanded, [...fresh, one, two], "me")).toEqual([...oneLanded, two]);
  });
});
