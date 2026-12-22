import { describe, expect, it } from "vitest";
import { COUNT_BEFORE_CHOICE, countsVisits, filterVisit, parseChoice } from "@/lib/client/consent";

describe("cookie choice", () => {
  it("accepts only the two known choices", () => {
    expect(parseChoice("all")).toBe("all");
    expect(parseChoice("needed")).toBe("needed");
    for (const bad of [null, undefined, "", "ALL", "yes", "true", 1, {}, "needed "]) expect(parseChoice(bad)).toBeNull();
  });

  it("never counts a visit after 'Only needed', always after 'Accept all'", () => {
    for (const before of [true, false]) {
      expect(countsVisits("needed", before)).toBe(false);
      expect(countsVisits("all", before)).toBe(true);
    }
  });

  it("before a choice, follows the one documented default", () => {
    expect(countsVisits(null, true)).toBe(true);
    expect(countsVisits(null, false)).toBe(false);
    expect(countsVisits(null)).toBe(COUNT_BEFORE_CHOICE);
  });

  it("drops the visit event itself when the visitor chose 'Only needed'", () => {
    const event = { type: "pageview", url: "https://www.sendastellar.online/" };
    expect(filterVisit(event, "needed")).toBeNull();
    expect(filterVisit(event, "all")).toBe(event);
    expect(filterVisit(event, null)).toBe(COUNT_BEFORE_CHOICE ? event : null);
  });
});
