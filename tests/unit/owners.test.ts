import { describe, expect, it } from "vitest";
import { ownersLine } from "@/lib/owners";

describe("premium post: owned, but not by one person only", () => {
  it("tells a visitor that they can own it too", () => {
    expect(ownersLine(0, "visitor")).toBe("No owners yet. Anyone can own it.");
    expect(ownersLine(1, "visitor")).toBe("1 owner. You can own it too.");
    expect(ownersLine(12, "visitor")).toBe("12 owners. You can own it too.");
  });
  it("tells an owner who else owns it, or that others can", () => {
    expect(ownersLine(1, "owner")).toBe("You are the first owner. Others can own it too.");
    expect(ownersLine(2, "owner")).toBe("You and 1 other own it.");
    expect(ownersLine(5, "owner")).toBe("You and 4 others own it.");
    // A count that has not caught up with the purchase yet never reads as "minus one".
    expect(ownersLine(0, "owner")).toBe("You are the first owner. Others can own it too.");
  });
  it("tells the seller that more people can still buy", () => {
    expect(ownersLine(0, "seller")).toBe("No owners yet. Any number of people can buy it.");
    expect(ownersLine(1, "seller")).toBe("1 owner. More people can still buy it.");
    expect(ownersLine(3, "seller")).toBe("3 owners. More people can still buy it.");
  });
  it("never says a post has one sole owner", () => {
    for (const view of ["seller", "owner", "visitor"] as const) for (const n of [0, 1, 2, 9]) expect(ownersLine(n, view)).not.toMatch(/^\d+ owners?$|only|sole|exclusive/i);
  });
});
