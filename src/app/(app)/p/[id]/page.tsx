"use client";

import { ActionError } from "@/components/ui/Dialogs";
import { FeedSkeleton } from "@/components/ui/Loading";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";
import { CommentForm } from "@/components/app/CommentForm";
import { PostCard } from "@/components/app/PostCard";
import { Avatar, Notice, timeAgo } from "@/components/ui/bits";
import { useSession } from "@/lib/client/session";
import type { Post, PublicProfile } from "@/lib/client/types";

type C = { id: string; body: string; created_at: string; author: Pick<PublicProfile, "username" | "avatar_url">; sending?: boolean };

/** How often the comments are looked up again while the post is open, so other people's comments appear without a reload. */
const COMMENTS_EVERY_MS = 4000;

export default function PostPage() {
  const { id } = useParams<{ id: string }>();
  const { api, profile } = useSession();
  const post = useSWR(`/api/posts/${id}`, (u: string) => api<Post>(u));
  // Looked up again every few seconds while this tab is on screen (it pauses in a hidden tab).
  const comments = useSWR(`/api/posts/${id}/comments`, (u: string) => api<C[]>(u), { refreshInterval: COMMENTS_EVERY_MS });

  /** The comment goes on screen the moment it is sent. If the server says no, it comes off again and the reason is shown. */
  async function addComment(text: string) {
    setErr(null);
    const author = { username: profile?.username ?? null, avatar_url: profile?.avatar_url ?? null };
    const standIn: C = { id: `sending-${crypto.randomUUID()}`, body: text, created_at: new Date().toISOString(), author, sending: true };
    await comments.mutate(
      async (now) => {
        const saved = await api<Pick<C, "id" | "body" | "created_at">>(`/api/posts/${id}/comments`, { body: { body: text } });
        return [...(now ?? []).filter((c) => c.id !== saved.id), { ...saved, author }];
      },
      { optimisticData: (now) => [...(now ?? []), standIn], rollbackOnError: true, revalidate: true },
    );
    post.mutate();
  }
  const [err, setErr] = useState<string | null>(null);
  if (post.error) return <div className="p-6"><Notice tone="danger">{(post.error as Error).message}</Notice></div>;
  if (!post.data) return <div className="mx-auto w-full max-w-[720px] px-4 py-6"><FeedSkeleton label="Loading post" /></div>;
  return (
    <div className="mx-auto w-full max-w-[780px]">
      <PostCard key={JSON.stringify([post.data.owned, post.data.like_count])} post={post.data} onChange={() => post.mutate()} />
      <CommentForm onSend={addComment} onError={setErr} />
      <ActionError error={err} onClose={() => setErr(null)} />
      <ul>
        {comments.data?.map((c) => (
          <li key={c.id} className="flex gap-3 border-b border-line px-4 py-3 md:px-6">
            <Avatar src={c.author.avatar_url} name={c.author.username} size={32} />
            <div><p className="text-sm"><Link href={`/u/${c.author.username}`} className="font-semibold hover:underline">@{c.author.username}</Link> <span className="text-slate">{c.sending ? "Sending" : timeAgo(c.created_at)}</span></p><p className="whitespace-pre-wrap break-words">{c.body}</p></div>
          </li>
        ))}
      </ul>
    </div>
  );
}
