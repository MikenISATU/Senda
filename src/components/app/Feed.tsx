"use client";

import { usePathname } from "next/navigation";
import useSWRInfinite from "swr/infinite";
import { Empty, Notice } from "@/components/ui/bits";
import { FeedSkeleton } from "@/components/ui/Loading";
import { useSession } from "@/lib/client/session";
import { useScrollMemory } from "@/lib/client/useScrollMemory";
import type { Post } from "@/lib/client/types";
import { PostCard } from "./PostCard";

type Page = { items: Post[]; next: string | null };

export function Feed({ query, empty, prepend }: { query: string; empty: React.ReactNode; prepend?: (refresh: () => void) => React.ReactNode }) {
  const { api } = useSession();
  const { data, error, size, setSize, mutate, isValidating } = useSWRInfinite<Page>(
    (i, prev: Page | null) => (i === 0 ? `/api/posts?${query}` : prev?.next ? `/api/posts?${query}&before=${encodeURIComponent(prev.next)}` : null),
    (u: string) => api<Page>(u),
  );
  // Coming back from a post returns to the same place in this list (see useScrollMemory).
  useScrollMemory(`${usePathname()}?${query}`, !!data);
  const items = data?.flatMap((p) => p.items) ?? [];
  const more = data?.[data.length - 1]?.next;
  return (
    <>
      {prepend?.(() => mutate())}
      {error && <div className="p-4"><Notice tone="danger">{(error as Error).message}</Notice></div>}
      {!data && !error && <FeedSkeleton />}
      {data && items.length === 0 && empty}
      <div aria-live="polite">
        {items.map((p) => <PostCard key={p.id} post={p} onChange={() => mutate()} onRemoved={() => mutate()} />)}
      </div>
      {more && (
        <div className="p-4 text-center">
          <button className="btn-outline" onClick={() => setSize(size + 1)} disabled={isValidating}>{isValidating ? "Loading" : "Show more"}</button>
        </div>
      )}
      {data && !more && items.length > 0 && <p className="py-8 text-center text-sm text-slate">That's everything for now.</p>}
    </>
  );
}

export { Empty };
