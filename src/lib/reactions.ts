/**
 * The reactions people can leave on a post or a chat message.
 * Shared by the server (what is accepted) and the browser (what is shown).
 * The database keeps the same list in a check (migration 0010).
 */
export const REACTIONS = [
  { key: "love", emoji: "❤️", label: "Love" },
  { key: "like", emoji: "👍", label: "Like" },
  { key: "haha", emoji: "😂", label: "Haha" },
  { key: "wow", emoji: "😮", label: "Wow" },
  { key: "sad", emoji: "😢", label: "Sad" },
  { key: "fire", emoji: "🔥", label: "Fire" },
] as const;

export type ReactionKey = (typeof REACTIONS)[number]["key"];
export const REACTION_KEYS = REACTIONS.map((r) => r.key) as [ReactionKey, ...ReactionKey[]];
/** What a plain tap on the heart gives, and what every like made before reactions counts as. */
export const DEFAULT_REACTION: ReactionKey = "love";

export const isReaction = (v: unknown): v is ReactionKey => typeof v === "string" && (REACTION_KEYS as string[]).includes(v);
export const emojiOf = (key: string | null | undefined) => REACTIONS.find((r) => r.key === key)?.emoji ?? REACTIONS[0].emoji;
export const labelOf = (key: string | null | undefined) => REACTIONS.find((r) => r.key === key)?.label ?? REACTIONS[0].label;

export type ReactionCount = { reaction: ReactionKey; count: number; mine: boolean };

/** Turns raw rows into counts per reaction, most used first, ties in the order of the list above. */
export function countReactions(rows: { reaction: string | null; profile_id?: string | null }[], viewerId: string | null): ReactionCount[] {
  const out = new Map<ReactionKey, ReactionCount>();
  for (const r of rows) {
    if (!isReaction(r.reaction)) continue;
    const cur = out.get(r.reaction) ?? { reaction: r.reaction, count: 0, mine: false };
    cur.count += 1;
    if (viewerId && r.profile_id === viewerId) cur.mine = true;
    out.set(r.reaction, cur);
  }
  return [...out.values()].sort((a, b) => b.count - a.count || REACTION_KEYS.indexOf(a.reaction) - REACTION_KEYS.indexOf(b.reaction));
}

/**
 * What a tap does. Tapping the reaction you already gave takes it back;
 * tapping a different one swaps it; tapping with none given adds it.
 */
export function nextReaction(current: string | null | undefined, tapped: ReactionKey): ReactionKey | null {
  return current === tapped ? null : tapped;
}
