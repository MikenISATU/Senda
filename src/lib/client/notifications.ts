"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { useActivity } from "@/components/ui/Activity";
import { useSession } from "./session";
import { supabaseLive } from "./supabase";
import type { PublicProfile } from "./types";

export const UNREAD_KEY = "/api/notifications/unread";
export const NOTIFICATIONS_KEY = "/api/notifications";

export type Notice = { id: string; type: string; body: string; entity_type: string | null; entity_id: string | null; read_at: string | null; created_at: string; actor: PublicProfile | null };

/** How often the number is re-checked: a slow safety check while the live link is up, a quick one while it is not. */
export const CHECK_MS = { live: 30_000, notLive: 10_000 } as const;

/** What the bell shows: nothing for zero, the number up to 99, then "99+". */
export function badgeText(unread: number): string | null {
  if (!Number.isFinite(unread) || unread < 1) return null;
  return unread > 99 ? "99+" : String(Math.floor(unread));
}

/** Where a notification leads when it is opened. */
export function noticeHref(n: Pick<Notice, "entity_type" | "entity_id" | "actor">): string {
  if (n.entity_type === "post") return `/p/${n.entity_id}`;
  if (n.entity_type === "job") return `/jobs/${n.entity_id}`;
  if (n.entity_type === "conversation") return `/messages/${n.entity_id}`;
  if (n.entity_type === "tx") return "/wallet";
  if (n.actor?.username) return `/u/${n.actor.username}`;
  return "/home";
}

/**
 * The notifications that came in after `since` and have not been opened: the ones worth a pop-up.
 * `since` is the time of the newest one already known, or null when the list has not been seen yet,
 * in which case nothing is new (signing in must not pop up yesterday's notifications).
 */
export function newNotices(list: Notice[], since: string | null): Notice[] {
  if (since === null) return [];
  const t = Date.parse(since);
  return list.filter((n) => !n.read_at && Date.parse(n.created_at) > t);
}
/** The time of the newest notification in the list, or the given fallback when the list is empty. */
export function newestTime(list: Notice[], fallback: string): string {
  return list.reduce((max, n) => (Date.parse(n.created_at) > Date.parse(max) ? n.created_at : max), fallback);
}
/** What the pop-up says and where it leads: the one notification, or a count when several came together. */
export function noticePopup(fresh: Notice[]): { label: string; href: string } | null {
  if (fresh.length === 0) return null;
  if (fresh.length > 1) return { label: `${fresh.length} new notifications`, href: "/notifications" };
  const n = fresh[0];
  return { label: `${n.actor?.username ? `@${n.actor.username} ` : ""}${n.body}`, href: noticeHref(n) };
}

/**
 * The number of new notifications, kept live, plus a small pop-up the moment one arrives.
 *
 * With realtime on, the database tells this browser the moment a notification is written for this person:
 * the number goes up by one straight away and the list is fetched again.
 * Without it (or while the live link is not connected) the number is re-checked every 10 seconds, and the
 * list is fetched again whenever the number has gone up.
 *
 * The list is also loaded here, as soon as the person is signed in, so the Notifications page opens
 * already filled instead of showing a loading state.
 */
export function useUnread(): number {
  const { api, profile, supabaseToken, status } = useSession();
  const { mutate } = useSWRConfig();
  const activity = useActivity();
  const path = usePathname();
  const ready = status === "ready" && !!profile?.id;
  // True only while the live link is really connected, so a refused or dropped link falls back to frequent checks.
  const [live, setLive] = useState(false);
  const { data } = useSWR(ready ? UNREAD_KEY : null, (u: string) => api<{ unread: number }>(u), { refreshInterval: live ? CHECK_MS.live : CHECK_MS.notLive, revalidateOnFocus: true, shouldRetryOnError: false });
  const list = useSWR(ready ? NOTIFICATIONS_KEY : null, (u: string) => api<Notice[]>(u), { revalidateOnFocus: true, shouldRetryOnError: false });

  useEffect(() => {
    const sb = supabaseLive(supabaseToken);
    if (!sb || !profile?.id) return;
    const ch = sb
      .channel(`notif:${profile.id}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `profile_id=eq.${profile.id}` }, () => {
        // Show +1 at once, then confirm the real number with the server.
        mutate(UNREAD_KEY, (cur: { unread: number } | undefined) => ({ unread: (cur?.unread ?? 0) + 1 }), { revalidate: true });
        mutate(NOTIFICATIONS_KEY);
      })
      .subscribe((state) => setLive(state === "SUBSCRIBED"));
    return () => { setLive(false); sb.removeChannel(ch); };
  }, [profile?.id, supabaseToken, mutate]);

  // The number went up on a routine check (no live link, or the live message was missed): fetch the list again.
  const lastUnread = useRef<number | null>(null);
  useEffect(() => {
    const n = data?.unread;
    if (n === undefined) return;
    if (lastUnread.current !== null && n > lastUnread.current) mutate(NOTIFICATIONS_KEY);
    lastUnread.current = n;
  }, [data?.unread, mutate]);

  // A pop-up for what is new since the list was last looked at. Not on the Notifications page itself, where it is already in view.
  const since = useRef<string | null>(null);
  const onPage = path === "/notifications";
  useEffect(() => {
    const rows = list.data;
    if (!rows) return;
    const popup = onPage ? null : noticePopup(newNotices(rows, since.current));
    // The first time, everything already there counts as known. The app's start time covers an empty list.
    since.current = newestTime(rows, since.current ?? new Date(0).toISOString());
    // Nor when the person is already looking at the thing it is about, such as the open conversation.
    if (popup && popup.href !== path) activity.note(popup.label, popup.href);
  }, [list.data, onPage, path, activity]);

  return data?.unread ?? 0;
}
