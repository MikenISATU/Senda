"use client";

import Link from "next/link";
import { useState } from "react";
import { Avatar, timeAgo } from "@/components/ui/bits";
import { hasExtras, reactionSummary, toThreads, type CommentRow } from "@/lib/comments";
import { DEFAULT_REACTION, type ReactionKey } from "@/lib/reactions";
import { CommentForm } from "./CommentForm";
import { ReactionButton } from "./Reactions";

type Props = {
  comments: CommentRow[];
  /** Sends a reply to the comment with this id. Rejects with a plain message when it is not posted. */
  onReply: (parentId: string, body: string) => Promise<void>;
  /** One reaction per person per comment: the same one again takes it back, another one swaps it. */
  onReact: (comment: CommentRow, reaction: ReactionKey) => void;
  onError: (message: string) => void;
};

/**
 * The comments under a post. Each comment has one reaction button (tap for a heart, hold for the others,
 * as on posts) and Reply. Replies sit under the comment they answer, one level deep.
 */
export function Comments({ comments, onReply, onReact, onError }: Props) {
  // The comment whose reply box is open. One box at a time.
  const [replyingTo, setReplyingTo] = useState<string | null>(null);

  function one(c: CommentRow, isReply: boolean) {
    const r = reactionSummary(c.reactions);
    const name = c.author.username;
    return (
      <div className="flex gap-3" data-comment={isReply ? "reply" : "comment"}>
        <Avatar src={c.author.avatar_url} name={name} size={isReply ? 28 : 32} />
        <div className="min-w-0 flex-1">
          <p className="text-sm"><Link href={`/u/${name}`} className="font-semibold hover:underline">@{name}</Link> <span className="text-slate">{c.sending ? "Sending" : timeAgo(c.created_at)}</span></p>
          <p className="whitespace-pre-wrap break-words">{c.body}</p>
          {/* Left out until the comment is saved, and when the database has no replies or comment reactions yet. */}
          {hasExtras(c) && !c.sending && (
            <div className="-ml-2.5 mt-0.5 flex flex-wrap items-center text-slate">
              <ReactionButton current={r.mine} count={r.count} others={r.others} onTap={() => onReact(c, r.mine ?? DEFAULT_REACTION)} onPick={(k) => onReact(c, k)} />
              <button type="button" className="tap rounded-full px-2.5 text-sm font-semibold hover:text-ink" aria-expanded={replyingTo === c.id} onClick={() => setReplyingTo(replyingTo === c.id ? null : c.id)}>Reply</button>
            </div>
          )}
          {replyingTo === c.id && (
            <CommentForm
              replyTo={name}
              // Answering a reply: start with their name, since the reply lands under the first comment.
              initial={isReply && name ? `@${name} ` : ""}
              onSend={async (text) => { await onReply(c.id, text); setReplyingTo(null); }}
              onError={onError}
              onCancel={() => setReplyingTo(null)}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <ul data-comments>
      {toThreads(comments).map(({ top, replies }) => (
        <li key={top.id} className="border-b border-line px-4 py-3 md:px-6">
          {one(top, false)}
          {replies.length > 0 && (
            <ul className="ml-11 mt-3 space-y-3 border-l border-line pl-3" aria-label={`Replies to @${top.author.username}`}>
              {replies.map((r) => <li key={r.id}>{one(r, true)}</li>)}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}
