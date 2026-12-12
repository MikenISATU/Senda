"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { supabaseOrigin } from "../supabaseUrl";

let anon: SupabaseClient | null = null;

/** Anon client. Used only for signed uploads. Live updates use supabaseLive() below. */
export function supabaseBrowser(): SupabaseClient | null {
  const url = supabaseOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  if (!anon) anon = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return anon;
}

let live: SupabaseClient | null = null;
let liveToken: string | null = null;

/**
 * Client for live updates: chat, reactions and the bell.
 *
 * It signs in to Supabase's live service with the short-lived token Senda's
 * server makes for this person, so the database's own access rules decide
 * what is pushed to this browser. The token is handed over through
 * `accessToken`. Setting it by hand with realtime.setAuth(token) does not
 * last: the library swaps it for the public key as soon as a channel joins,
 * and then nothing protected is delivered.
 *
 * Returns null when live updates are not set up or there is no token yet.
 */
export function supabaseLive(token: string | null | undefined): SupabaseClient | null {
  const url = supabaseOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key || !token) return null;
  liveToken = token;
  if (!live) live = createClient(url, key, { accessToken: async () => liveToken ?? key });
  // Also set it directly, so it is already in place when the first channel joins, and a renewed token reaches channels that are open.
  // Because `accessToken` above returns the same token, the library's own refreshes keep it instead of replacing it.
  void live.realtime.setAuth(token).catch(() => null);
  return live;
}
