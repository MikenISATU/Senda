import type { ReactionCount } from "./reactions";

/** A comment as the post page shows it. */
export type CommentRow = {
  id: string;
  body: string;
  created_at: string;
  author: { username: string | null; avatar_url: string | null };
  /**
   * The comment this one answers, or null for a comment on the post itself.
   * Missing altogether when the database has no replies yet (migration 0013 not run):
   * the page then leaves the Reply and reaction controls out.
   */
  parent_id?: string | null;
  reactions?: ReactionCount[];
  /** Shown the moment it is sent, before the server has saved it. */
  sending?: boolean;
};

export type CommentThread = { top: CommentRow; replies: CommentRow[] };

/** True when the database supports replies and comment reactions for this comment. */
export const hasExtras = (c: CommentRow) => c.parent_id !== undefined;

/**
 * Groups a flat list (oldest first) into comments with their replies under them.
 * Order is kept. A reply whose first comment is not in the list (it was removed, or is past the
 * list's limit) is shown as a comment of its own, so nothing a person wrote goes missing.
 */
export function toThreads(list: CommentRow[]): CommentThread[] {
  const threads: CommentThread[] = [];
  const byTop = new Map<string, CommentThread>();
  const top = new Set(list.filter((c) => !c.parent_id).map((c) => c.id));
  for (const c of list) {
    if (c.parent_id && top.has(c.parent_id)) continue;
    const t = { top: c, replies: [] };
    threads.push(t);
    byTop.set(c.id, t);
  }
  for (const c of list) if (c.parent_id && top.has(c.parent_id)) byTop.get(c.parent_id)?.replies.push(c);
  return threads;
}

/** How many reactions a comment has, and which one is the viewer's. */
export function reactionSummary(reactions: ReactionCount[] | undefined) {
  const list = reactions ?? [];
  const mine = list.find((r) => r.mine)?.reaction ?? null;
  return { mine, count: list.reduce((n, r) => n + r.count, 0), others: list.filter((r) => r.reaction !== mine).slice(0, 3).map((r) => r.reaction) };
}
