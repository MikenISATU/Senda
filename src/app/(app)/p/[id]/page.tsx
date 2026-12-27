"use client";

import { ActionError } from "@/components/ui/Dialogs";
import { FeedSkeleton } from "@/components/ui/Loading";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";
import { CommentForm } from "@/components/app/CommentForm";
import { Comments } from "@/components/app/Comments";
import { applyReaction } from "@/components/app/Reactions";
import { PostCard } from "@/components/app/PostCard";
import { Notice } from "@/components/ui/bits";
import { useSession } from "@/lib/client/session";
import type { Post } from "@/lib/client/types";
import type { CommentRow as C } from "@/lib/comments";
import type { ReactionKey } from "@/lib/reactions";

/** How often the comments are looked up again while the post is open, so other people's comments appear without a reload. */
const COMMENTS_EVERY_MS = 4000;

export default function PostPage() {
  const { id } = useParams<{ id: string }>();
  const { api, profile } = useSession();
  const post = useSWR(`/api/posts/${id}`, (u: string) => api<Post>(u));
  // Looked up again every few seconds while this tab is on screen (it pauses in a hidden tab).
  const comments = useSWR(`/api/posts/${id}/comments`, (u: string) => api<C[]>(u), { refreshInterval: COMMENTS_EVERY_MS });
  const [err, setErr] = useState<string | null>(null);

  /**
   * The comment (or reply, when parentId is given) goes on screen the moment it is sent.
   * If the server says no, it comes off again and the reason is shown.
   */
  async function addComment(text: string, parentId?: string) {
    setErr(null);
    const author = { username: profile?.username ?? null, avatar_url: profile?.avatar_url ?? null };
    // A reply shows under the first comment of its thread, which is where the server keeps it.
    const shownUnder = parentId ? (comments.data?.find((c) => c.id === parentId)?.parent_id ?? parentId) : undefined;
    const standIn: C = { id: `sending-${crypto.randomUUID()}`, body: text, created_at: new Date().toISOString(), author, sending: true, ...(parentId ? { parent_id: shownUnder } : {}) };
    await comments.mutate(
      async (now) => {
        const saved = await api<Pick<C, "id" | "body" | "created_at" | "parent_id">>(`/api/posts/${id}/comments`, { body: parentId ? { body: text, parentId } : { body: text } });
        return [...(now ?? []).filter((c) => c.id !== saved.id), { ...saved, author }];
      },
      { optimisticData: (now) => [...(now ?? []), standIn], rollbackOnError: true, revalidate: true },
    );
    post.mutate();
  }

  /** The reaction shows at once. If the server says no, it is taken back and the reason is shown. */
  async function react(c: C, reaction: ReactionKey) {
    setErr(null);
    const apply = (now: C[] | undefined) => (now ?? []).map((x) => (x.id === c.id ? { ...x, reactions: applyReaction(x.reactions, reaction) } : x));
    try {
      await comments.mutate(
        async (now) => { await api(`/api/posts/${id}/comments/${c.id}/reactions`, { body: { reaction } }); return apply(now); },
        { optimisticData: apply, rollbackOnError: true, revalidate: true },
      );
    } catch (e) {
      setErr((e as Error).message || "Your reaction was not saved. Try again.");
    }
  }
  if (post.error) return <div className="p-6"><Notice tone="danger">{(post.error as Error).message}</Notice></div>;
  if (!post.data) return <div className="mx-auto w-full max-w-[720px] px-4 py-6"><FeedSkeleton label="Loading post" /></div>;
  return (
    <div className="mx-auto w-full max-w-[780px]">
      <PostCard key={JSON.stringify([post.data.owned, post.data.like_count])} post={post.data} onChange={() => post.mutate()} />
      <CommentForm onSend={addComment} onError={setErr} />
      <ActionError error={err} onClose={() => setErr(null)} />
      <Comments comments={comments.data ?? []} onReply={(parentId, text) => addComment(text, parentId)} onReact={react} onError={setErr} />
    </div>
  );
}
