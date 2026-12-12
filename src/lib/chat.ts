/**
 * Small rules for the chat screen: when a message counts as seen, and who is
 * typing right now. No network calls here, so they can be tested on their own.
 */

/** When each other person in the chat last read it. */
export type ChatRead = { profile_id: string; last_read_at: string | null };

/** A "typing" signal is repeated every few seconds while the person types, and forgotten soon after it stops. */
export const TYPING_SEND_EVERY_MS = 2500;
export const TYPING_SHOWN_FOR_MS = 6000;

/**
 * True when every other person in the chat has opened it since this message
 * was sent. With nobody else in the chat, nothing is ever "seen".
 */
export function seenByOthers(createdAt: string, reads: ChatRead[] | undefined | null): boolean {
  if (!reads?.length) return false;
  const sent = Date.parse(createdAt);
  if (Number.isNaN(sent)) return false;
  return reads.every((r) => !!r.last_read_at && Date.parse(r.last_read_at) >= sent);
}

/** The people whose last typing signal is still fresh. `signals` maps a person's id to when their last signal arrived. */
export function typingNow(signals: Record<string, number>, nowMs: number): string[] {
  return Object.keys(signals).filter((id) => nowMs - signals[id] < TYPING_SHOWN_FOR_MS);
}

/** "@ana is typing", "@ana and @ben are typing", "Several people are typing". */
export function typingLabel(usernames: (string | null | undefined)[]): string {
  const names = usernames.map((u) => (u ? `@${u}` : "Someone"));
  if (names.length === 0) return "";
  if (names.length === 1) return `${names[0]} is typing`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing`;
  return "Several people are typing";
}

/** The time of the newest message that someone else sent, or null. Used to tell them once that it was seen. */
export function newestFromOthers(messages: { sender_id: string | null; created_at: string }[], me: string | null | undefined): string | null {
  let newest: string | null = null;
  for (const m of messages) if (m.sender_id && m.sender_id !== me && (!newest || m.created_at > newest)) newest = m.created_at;
  return newest;
}
