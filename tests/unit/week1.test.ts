import { describe, expect, it } from "vitest";
import { handleProblem, partsOf, percentToBps, sharesProblem, tidyHandle } from "@/lib/week1";

describe("Week 1 test page rules (the same as the contracts)", () => {
  it("tidies a handle and applies the registry's rule: 3 to 20 of a-z, 0-9 and _", () => {
    expect(tidyHandle("  @Web3Iloilo ")).toBe("web3iloilo");
    for (const ok of ["abc", "web3iloilo", "a_b_1", "x".repeat(20), "@Miken"]) expect(handleProblem(ok)).toBeNull();
    expect(handleProblem("ab")).toMatch(/at least 3/);
    expect(handleProblem("x".repeat(21))).toMatch(/20 characters or fewer/);
    for (const bad of ["has space", "dash-ed", "dot.ted", "émile", "a@b"]) expect(handleProblem(bad)).toMatch(/letters, numbers and the underscore/);
  });

  it("turns a percentage into basis points, with two decimals at most", () => {
    expect(percentToBps("60")).toBe(6000);
    expect(percentToBps("12.5")).toBe(1250);
    expect(percentToBps("33.33")).toBe(3333);
    expect(percentToBps("100")).toBe(10000);
    expect(percentToBps("0")).toBe(0);
    for (const bad of ["", "abc", "1.234", "-5", "1e2", ".5", "5."]) expect(percentToBps(bad)).toBeNull();
  });

  it("accepts shares only when the contract would", () => {
    const s = (...pairs: [string, string][]) => pairs.map(([username, percent]) => ({ username, percent }));
    expect(sharesProblem(s(["miken", "60"], ["web3iloilo", "40"]))).toBeNull();
    expect(sharesProblem(s(["miken", "100"]))).toBeNull();
    expect(sharesProblem(s(["a1", "33.33"], ["b1", "33.33"], ["c1", "33.34"]))).toBeNull();
    expect(sharesProblem([])).toMatch(/at least one/);
    expect(sharesProblem(s(["a", "20"], ["b", "20"], ["c", "20"], ["d", "20"], ["e", "10"], ["f", "10"]))).toMatch(/5 people at most/);
    expect(sharesProblem(s(["miken", "60"], ["", "40"]))).toMatch(/needs a username/);
    expect(sharesProblem(s(["miken", "60"], ["@Miken", "40"]))).toMatch(/only once/);
    expect(sharesProblem(s(["miken", "60"], ["ryan", "0"]))).toMatch(/above 0/);
    expect(sharesProblem(s(["miken", "60"], ["ryan", "x"]))).toMatch(/above 0/);
    expect(sharesProblem(s(["miken", "60"], ["ryan", "30"]))).toBe("The shares add up to 90%. They must add up to 100%.");
    expect(sharesProblem(s(["miken", "60"], ["ryan", "50"]))).toBe("The shares add up to 110%. They must add up to 100%.");
  });

  it("works out each part like the contract: rounded down, the last person gets the rest, nothing is lost", () => {
    expect(partsOf(100_000_000n, [6000, 4000])).toEqual([60_000_000n, 40_000_000n]);
    expect(partsOf(10n, [3333, 3333, 3334])).toEqual([3n, 3n, 4n]);
    expect(partsOf(1n, [9999, 1])).toEqual([0n, 1n]);
    for (const [price, bps] of [[123_456_789n, [2500, 2500, 5000]], [7n, [1, 9999]], [1_000_000_007n, [2000, 2000, 2000, 2000, 2000]]] as const) {
      expect(partsOf(price, [...bps]).reduce((a, b) => a + b, 0n)).toBe(price);
    }
  });
});

describe("the test page's switch between the two handle registries", () => {
  it("opens on the registry in use unless the address names the first one", async () => {
    const { week1VersionFrom, WEEK1_TABS } = await import("@/lib/week1");
    expect(week1VersionFrom(null)).toBe(2);
    expect(week1VersionFrom(undefined)).toBe(2);
    expect(week1VersionFrom("2")).toBe(2);
    expect(week1VersionFrom("1")).toBe(1);
    for (const odd of ["", "0", "3", "v1", "1; drop"]) expect(week1VersionFrom(odd)).toBe(2);
    // The registry in use is the first choice shown.
    expect(WEEK1_TABS.map((t) => t.version)).toEqual([2, 1]);
  });
});
