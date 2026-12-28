"use client";

import { usePrivy } from "@privy-io/react-auth";
import { useCreateWallet } from "@privy-io/react-auth/extended-chains";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch, ApiError } from "./api";
import type { PublicConfig } from "./types";

type Profile = {
  id: string; username: string | null; display_name: string | null; bio: string | null; avatar_url: string | null;
  role: "user" | "admin" | "mediator"; onboarded_at: string | null; follower_count: number; following_count: number;
};

type SessionState = {
  status: "loading" | "signed-out" | "provisioning" | "ready" | "error";
  error: string | null;
  profile: Profile | null;
  wallet: string | null;
  config: PublicConfig | null;
  supabaseToken: string | null;
  api: <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;
  refresh: () => Promise<void>;
  /** Runs the account set-up again after it failed, without a page reload. */
  retry: () => void;
  login: () => void;
  logout: () => Promise<void>;
};

const Ctx = createContext<SessionState | null>(null);

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Retries a set-up step when the cause is likely to pass on its own: no connection,
 * a server hiccup, too many requests at once, or a wallet Privy is still creating.
 * Anything else (a real "no") is thrown straight away.
 */
async function withRetry<T>(step: () => Promise<T>, tries = 3): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await step();
    } catch (e) {
      const passing = e instanceof ApiError && (e.status === 0 || e.status >= 500 || e.status === 429 || e.code === "WALLET_PENDING");
      if (!passing || i >= tries - 1) throw e;
      await pause(900 * (i + 1));
    }
  }
}

/**
 * Bridges Privy auth to Senda:
 *   1. Privy email OTP login (Privy is the identity authority)
 *   2. POST /api/session with the Privy access token -> server verifies it and maps to a profile
 *   3. If the user has no Stellar wallet, create one in Privy (chainType "stellar")
 *   4. POST /api/wallet/register -> server re-checks ownership with Privy's API
 */
export function SessionProvider({ children }: { children: React.ReactNode }) {
  const { ready, authenticated, user, getAccessToken, login, logout: privyLogout } = usePrivy();
  const { createWallet } = useCreateWallet();
  const [s, setS] = useState<Omit<SessionState, "api" | "refresh" | "retry" | "login" | "logout">>({
    status: "loading", error: null, profile: null, wallet: null, config: null, supabaseToken: null,
  });
  const provisioning = useRef(false);
  /** Goes up by one each time the person asks to try the set-up again. */
  const [attempt, setAttempt] = useState(0);
  /** The Privy user this session was last set up for, so the work is not repeated every time Privy refreshes its user object. */
  const setUpFor = useRef<string | null>(null);

  const api = useCallback(<T,>(path: string, init?: { method?: string; body?: unknown }) => apiFetch<T>(getAccessToken, path, init), [getAccessToken]);

  const refresh = useCallback(async () => {
    const r = await api<{ profile: Profile; wallet: string | null; supabase: { token: string } | null; config: PublicConfig }>("/api/session", { method: "POST", body: {} });
    setS((p) => ({ ...p, status: "ready", error: null, profile: r.profile, wallet: r.wallet, config: r.config, supabaseToken: r.supabase?.token ?? null }));
    return void r;
  }, [api]);

  useEffect(() => {
    if (!ready) return;
    if (!authenticated || !user) {
      setUpFor.current = null;
      setS({ status: "signed-out", error: null, profile: null, wallet: null, config: null, supabaseToken: null });
      return;
    }
    if (provisioning.current || setUpFor.current === user.id) return;
    provisioning.current = true;
    (async () => {
      try {
        setS((p) => ({ ...p, status: "provisioning" }));
        const sess = await withRetry(() => api<{ profile: Profile; wallet: string | null; supabase: { token: string } | null; config: PublicConfig }>("/api/session", { method: "POST", body: {} }));
        let wallet = sess.wallet;
        if (!wallet) {
          type LA = { type: string; chainType?: string; address?: string };
          let stellar = (user.linkedAccounts as unknown as LA[]).find((a) => a.type === "wallet" && a.chainType === "stellar")?.address;
          if (!stellar) {
            try {
              stellar = (await createWallet({ chainType: "stellar" })).wallet.address;
            } catch (e) {
              // Often the wallet exists already (made in another tab, or a moment ago). The server looks it up below.
              console.warn("[senda] wallet creation did not finish in this tab; asking the server", e);
            }
          }
          // With no address, the server links the wallet Privy holds for this user, and waits briefly if it is still being made.
          const reg = await withRetry(() => api<{ address: string }>("/api/wallet/register", { body: stellar ? { address: stellar } : {} }), 4);
          wallet = reg.address;
        }
        setUpFor.current = user.id;
        setS({ status: "ready", error: null, profile: sess.profile, wallet, config: sess.config, supabaseToken: sess.supabase?.token ?? null });
      } catch (e) {
        const msg = e instanceof ApiError && e.code === "NOT_CONFIGURED" ? `Server setup incomplete: ${e.message}` : (e as Error).message;
        setS((p) => ({ ...p, status: "error", error: msg }));
      } finally {
        provisioning.current = false;
      }
    })();
  }, [ready, authenticated, user, api, createWallet, attempt]);

  // The chat connection uses a token that lasts an hour. Renew it quietly while the app stays open.
  useEffect(() => {
    if (s.status !== "ready") return;
    let renewed = Date.now();
    const renew = () => { renewed = Date.now(); refresh().catch(() => null); };
    const t = setInterval(renew, 45 * 60_000);
    // A sleeping laptop or a tab left in the background does not run timers on time, so the token can run out
    // unnoticed and live updates stop. Coming back to the tab renews it if it is due.
    const onShow = () => { if (document.visibilityState === "visible" && Date.now() - renewed > 45 * 60_000) renew(); };
    document.addEventListener("visibilitychange", onShow);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onShow); };
  }, [s.status, refresh]);

  const value = useMemo<SessionState>(
    () => ({
      ...s,
      api,
      refresh,
      retry: () => setAttempt((n) => n + 1),
      login,
      logout: async () => {
        await privyLogout();
        setS({ status: "signed-out", error: null, profile: null, wallet: null, config: null, supabaseToken: null });
      },
    }),
    [s, api, refresh, login, privyLogout],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}
