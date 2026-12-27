/**
 * The sign-up step that links a new person's wallet, run against stand-ins for Privy and the database.
 * The case that used to fail: the wallet was made a moment ago, Privy does not list it yet, and the
 * browser already knows its address. That must come back as "not ready yet, try again", never as "not yours".
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const MINE = "GD3SXKJ6EW5PEZZUBHVXHFUJS3RQLQ7UE4XBVQUESDWB3LNWYFVQ4DOA";
const OTHER = "GCWPFDF4UQ2VYQH3PSOIXRBEWBRPIQH2WY4NXEVT5BCZQHHZYV7W66SX";
const STRANGER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

const state = vi.hoisted(() => ({
  linked: null as string | null,
  privyAnswers: [] as { address: string; walletId: string | null }[][],
  privyCalls: 0,
  inserted: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/server/auth", () => ({
  requireUser: async () => ({ profile: { id: "p1" }, privyUserId: "did:privy:1", wallet: state.linked }),
  walletOf: async () => state.linked,
}));
vi.mock("@/lib/server/privy", () => ({
  // Each call gets the next answer; the last answer repeats.
  getPrivyIdentity: async () => ({ email: null, stellarWallets: state.privyAnswers[Math.min(state.privyCalls++, state.privyAnswers.length - 1)] ?? [] }),
}));
vi.mock("@/lib/server/env", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  env: () => ({ STELLAR_NETWORK: "testnet", NEXT_PUBLIC_APP_URL: "http://localhost:3000" }),
}));
vi.mock("@/lib/server/supabase", () => ({
  must: <T,>(r: { data: T }) => r.data,
  db: () => ({
    rpc: async () => ({ data: true, error: null }),
    from: (table: string) => ({ insert: async (row: Record<string, unknown>) => { if (table === "linked_wallets") state.inserted.push(row); return { error: null }; } }),
  }),
}));

async function register(address?: string) {
  const { POST } = await import("@/app/api/wallet/register/route");
  const res = await POST(new NextRequest("http://localhost:3000/api/wallet/register", { method: "POST", body: JSON.stringify(address ? { address } : {}) }), undefined as never);
  const answer = (await res.json()) as { data?: { address?: string }; error?: { code?: string; message?: string } };
  return { status: res.status, json: { address: answer.data?.address, error: answer.error } };
}
const codeOf = (j: Awaited<ReturnType<typeof register>>["json"]) => j.error?.code;

beforeEach(() => { state.linked = null; state.privyAnswers = []; state.privyCalls = 0; state.inserted = []; });

describe("linking a wallet at sign-up", () => {
  it("answers 'not ready yet' when Privy has not listed the new wallet, even though the browser named it", async () => {
    state.privyAnswers = [[]];
    const r = await register(MINE);
    expect(r.status).toBe(409);
    expect(codeOf(r.json)).toBe("WALLET_PENDING");
    expect(JSON.stringify(r.json)).not.toContain("not a Stellar wallet owned");
    expect(state.inserted).toEqual([]);
  });

  it("links the wallet as soon as Privy lists it", async () => {
    state.privyAnswers = [[], [{ address: MINE, walletId: "w1" }]];
    const r = await register(MINE);
    expect(r.status).toBe(200);
    expect(r.json.address).toBe(MINE);
    expect(state.inserted).toHaveLength(1);
    expect(state.inserted[0]).toMatchObject({ profile_id: "p1", address: MINE, network: "testnet", privy_wallet_id: "w1", is_primary: true });
  });

  it("never links an address Privy does not list for this person: it links the person's own wallet instead", async () => {
    state.privyAnswers = [[{ address: OTHER, walletId: "w2" }]];
    const r = await register(STRANGER);
    expect(r.status).toBe(200);
    expect(r.json.address).toBe(OTHER);
    expect(state.inserted.map((w) => w.address)).toEqual([OTHER]);
  });

  it("links the wallet Privy lists when the browser names none", async () => {
    state.privyAnswers = [[{ address: MINE, walletId: "w1" }]];
    const r = await register();
    expect(r.json.address).toBe(MINE);
    expect(state.privyCalls).toBe(1);
  });

  it("keeps the wallet already linked, and refuses to swap it for a different one", async () => {
    state.linked = MINE;
    expect((await register(MINE)).json.address).toBe(MINE);
    expect((await register()).json.address).toBe(MINE);
    const swap = await register(OTHER);
    expect(swap.status).toBe(409);
    expect(state.inserted).toEqual([]);
    expect(state.privyCalls).toBe(0);
  });
});
