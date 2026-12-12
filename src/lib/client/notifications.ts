"use client";

import { useEffect, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { useSession } from "./session";
import { supabaseBrowser } from "./supabase";

export const UNREAD_KEY = "/api/notifications/unread";
const LIST_KEY = "/api/notifications";

/** What the bell shows: nothing for zero, the number up to 99, then "99+". */
export function badgeText(unread: number): string | null {
  if (!Number.isFinite(unread) || unread < 1) return null;
  return unread > 99 ? "99+" : String(Math.floor(unread));
}

/**
 * The number of new notifications, kept live.
 * With realtime on, the database tells this browser the moment a notification
 * is written for this person, and the number goes up by one straight away.
 * Without it (or while the live link is not connected) the number is re-checked every 20 seconds.
 */
export function useUnread(): number {
  const { api, profile, supabaseToken, status } = useSession();
  const { mutate } = useSWRConfig();
  const ready = status === "ready" && !!profile?.id;
  // True only while the live link is really connected, so a refused or dropped link falls back to frequent checks.
  const [live, setLive] = useState(false);
  const { data } = useSWR(ready ? UNREAD_KEY : null, (u: string) => api<{ unread: number }>(u), { refreshInterval: live ? 60_000 : 20_000, revalidateOnFocus: true, shouldRetryOnError: false });

  useEffect(() => {
    const sb = supabaseBrowser();
    if (!sb || !supabaseToken || !profile?.id) return;
    sb.realtime.setAuth(supabaseToken);
    const ch = sb
      .channel(`notif:${profile.id}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `profile_id=eq.${profile.id}` }, () => {
        // Show +1 at once, then confirm the real number with the server.
        mutate(UNREAD_KEY, (cur: { unread: number } | undefined) => ({ unread: (cur?.unread ?? 0) + 1 }), { revalidate: true });
        mutate(LIST_KEY);
      })
      .subscribe((state) => setLive(state === "SUBSCRIBED"));
    return () => { setLive(false); sb.removeChannel(ch); };
  }, [profile?.id, supabaseToken, mutate]);

  return data?.unread ?? 0;
}
