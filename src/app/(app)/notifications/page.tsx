"use client";

import { ListSkeleton } from "@/components/ui/Loading";
import Link from "next/link";
import { useEffect } from "react";
import useSWR, { useSWRConfig } from "swr";
import { PageHeader } from "@/components/app/AppShell";
import { Avatar, Empty, timeAgo } from "@/components/ui/bits";
import { NOTIFICATIONS_KEY, noticeHref as hrefFor, UNREAD_KEY, type Notice as N } from "@/lib/client/notifications";
import { useSession } from "@/lib/client/session";

export default function NotificationsPage() {
  const { api } = useSession();
  // The list is already loaded and kept fresh by the bell (see useUnread), so this page opens filled and
  // a new notification appears at the top by itself. The slow re-check here is only a safety net.
  const { data } = useSWR(NOTIFICATIONS_KEY, (u: string) => api<N[]>(u), { refreshInterval: 30_000 });
  const { mutate } = useSWRConfig();
  // Opening this page marks everything as seen, which also clears the number on the bell.
  useEffect(() => {
    if (!data?.some((n) => !n.read_at)) return;
    api("/api/notifications", { body: {} }).then(() => mutate(UNREAD_KEY, { unread: 0 }, { revalidate: false })).catch(() => null);
  }, [data, api, mutate]);
  return (
    <div className="mx-auto w-full max-w-[780px]">
      <PageHeader title="Notifications" />
      {!data ? <ListSkeleton label="Loading notifications" /> : data.length === 0 ? <Empty title="No notifications yet">Likes, tips, payments, messages and job updates show up here.</Empty> : (
        <ul>
          {data.map((n) => (
            <li key={n.id}>
              <Link href={hrefFor(n)} className={`flex items-center gap-3 border-b border-line px-4 py-3 hover:bg-white md:px-6 ${n.read_at ? "" : "bg-cobalt-soft/50"}`}>
                <Avatar src={n.actor?.avatar_url} name={n.actor?.username ?? "S"} size={36} />
                <p className="min-w-0 flex-1">{n.actor ? <b>@{n.actor.username} </b> : null}{n.body}</p>
                <span className="text-sm text-slate">{timeAgo(n.created_at)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
