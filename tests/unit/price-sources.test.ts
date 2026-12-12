import { describe, expect, it, vi } from "vitest";
import type { PriceSheet } from "@/lib/prices";

const fresh = (o: Partial<PriceSheet> = {}): PriceSheet => ({ source: "Reflector", updatedAt: new Date().toISOString(), stale: false, usd: { XLM: "0.1240869", USDC: "0.9998087" }, fiat: { EUR: "1.0805100" }, ...o });

describe("price sources and their fallbacks", () => {
  it("looks prices up for the real XLM and USDC tokens on Stellar's public network", async () => {
    const { marketTokens } = await import("@/lib/server/market");
    expect(marketTokens()).toEqual({
      XLM: "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA",
      USDC: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
    });
  });

  it("reads a GeckoTerminal answer and refuses one that is incomplete or absurd", async () => {
    const { marketTokens, parseGeckoTerminal } = await import("@/lib/server/market");
    const t = marketTokens();
    const answer = (prices: Record<string, unknown>) => ({ data: { id: "x", type: "simple_token_price", attributes: { token_prices: prices } } });
    expect(parseGeckoTerminal(answer({ [t.XLM]: "0.124312345678", [t.USDC]: "0.9994" }))).toEqual({ XLM: "0.1243123", USDC: "0.9994000" });
    // Some networks answer with lower-case addresses.
    expect(parseGeckoTerminal(answer({ [t.XLM.toLowerCase()]: "0.1243", [t.USDC.toLowerCase()]: "1.0001" }))).toEqual({ XLM: "0.1243000", USDC: "1.0001000" });
    expect(parseGeckoTerminal(answer({ [t.XLM]: "0.1243" }))).toBeNull();
    expect(parseGeckoTerminal(answer({ [t.XLM]: null, [t.USDC]: "1" }))).toBeNull();
    expect(parseGeckoTerminal(answer({ [t.XLM]: "2500", [t.USDC]: "1" }))).toBeNull();
    expect(parseGeckoTerminal(answer({ [t.XLM]: "0.12", [t.USDC]: "0.5" }))).toBeNull();
    expect(parseGeckoTerminal({ errors: [{ status: "429" }] })).toBeNull();
    expect(parseGeckoTerminal(null)).toBeNull();
  });

  it("reads a CoinGecko answer and refuses a broken one", async () => {
    const { parseCoinGecko } = await import("@/lib/server/market");
    expect(parseCoinGecko({ stellar: { usd: 0.1243 }, "usd-coin": { usd: 0.9998 } })).toEqual({ XLM: "0.1243000", USDC: "0.9998000" });
    expect(parseCoinGecko({ stellar: { usd: 0 }, "usd-coin": { usd: 1 } })).toBeNull();
    expect(parseCoinGecko({ stellar: {} })).toBeNull();
    expect(parseCoinGecko("oops")).toBeNull();
  });

  it("asks the back-up sources in order and survives one being down", async () => {
    const { marketPrices } = await import("@/lib/server/market");
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const good = { XLM: "0.1243000", USDC: "0.9998000" };
    const second = vi.fn(async () => good);
    expect(await marketPrices([{ name: "GeckoTerminal", read: async () => { throw new Error("HTTP 429"); } }, { name: "CoinGecko", read: second }])).toEqual({ source: "CoinGecko", usd: good });
    const never = vi.fn(async () => good);
    expect(await marketPrices([{ name: "GeckoTerminal", read: async () => good }, { name: "CoinGecko", read: never }])).toEqual({ source: "GeckoTerminal", usd: good });
    expect(never).not.toHaveBeenCalled();
    expect(await marketPrices([{ name: "GeckoTerminal", read: async () => null }, { name: "CoinGecko", read: async () => { throw new Error("down"); } }])).toBeNull();
    quiet.mockRestore();
  });

  it("uses Reflector while it is fresh and never calls the back-ups", async () => {
    const { buildSheet } = await import("@/lib/server/oracle");
    const market = vi.fn(async () => null);
    const sheet = await buildSheet({ reflector: async () => fresh(), market });
    expect(sheet.source).toBe("Reflector");
    expect(market).not.toHaveBeenCalled();
  });

  it("switches to a back-up when Reflector is old, empty or unreachable, and keeps Reflector's other currencies", async () => {
    const { buildSheet } = await import("@/lib/server/oracle");
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const backup = async () => ({ source: "GeckoTerminal" as const, usd: { XLM: "0.1243000", USDC: "0.9994000" } });
    const old = await buildSheet({ reflector: async () => fresh({ stale: true, usd: { XLM: "0.09", USDC: "1" } }), market: backup });
    expect(old).toMatchObject({ source: "GeckoTerminal", stale: false, usd: { XLM: "0.1243000" }, fiat: { EUR: "1.0805100" } });
    const empty = await buildSheet({ reflector: async () => fresh({ usd: {} }), market: backup });
    expect(empty.source).toBe("GeckoTerminal");
    const down = await buildSheet({ reflector: async () => { throw new Error("rpc down"); }, market: backup });
    expect(down).toMatchObject({ source: "GeckoTerminal", stale: false, fiat: {} });
    quiet.mockRestore();
  });

  it("shows nothing rather than a wrong number when every source fails", async () => {
    const { buildSheet } = await import("@/lib/server/oracle");
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const sheet = await buildSheet({ reflector: async () => { throw new Error("rpc down"); }, market: async () => null });
    expect(sheet).toMatchObject({ stale: true, usd: {} });
    quiet.mockRestore();
  });
});
