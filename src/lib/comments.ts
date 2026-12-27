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

/** At most this many people are told about one comment because they were tagged in it. */
export const MENTION_LIMIT = 10;
/** At most this many other people in a thread are told about a new reply in it. */
export const THREAD_NOTICE_LIMIT = 20;

/**
 * The usernames tagged in a comment (written as @name), lower-cased, each once, in the order written.
 * A username is 3 to 20 letters, digits or underscores. An @ in the middle of a word (an email address) is not a tag.
 */
export function mentionsIn(body: string): string[] {
  const found: string[] = [];
  for (const m of body.matchAll(/(?<![a-z0-9_@.])@([a-z0-9_]{3,20})(?![a-z0-9_])/gi)) {
    const name = m[1].toLowerCase();
    if (!found.includes(name)) found.push(name);
    if (found.length >= MENTION_LIMIT) break;
  }
  return found;
}

export type CommentNotice = { profile_id: string; type: "comment" | "mention"; body: string };

/**
 * Who is told about a new comment or reply, and in which words.
 * Each person is told once, with the reason that concerns them most, and the writer is never told about their own comment.
 * In order: the person whose comment was answered, the people tagged, the other people in that thread, the post's author.
 */
export function commentNotices(input: { writer: string; postAuthor: string; answered?: string | null; tagged?: string[]; thread?: string[] }): CommentNotice[] {
  const out: CommentNotice[] = [];
  const add = (profile_id: string | null | undefined, type: CommentNotice["type"], body: string) => {
    if (!profile_id || profile_id === input.writer || out.some((n) => n.profile_id === profile_id)) return;
    out.push({ profile_id, type, body });
  };
  add(input.answered, "comment", "replied to your comment");
  for (const id of (input.tagged ?? []).slice(0, MENTION_LIMIT)) add(id, "mention", "mentioned you in a comment");
  // The newest people in the thread first, so a long thread tells the ones most likely still reading.
  for (const id of [...new Set([...(input.thread ?? [])].reverse())].slice(0, THREAD_NOTICE_LIMIT)) add(id, "comment", "replied in a thread you are in");
  add(input.postAuthor, "comment", "commented on your post");
  return out;
}
