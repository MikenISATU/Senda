import { describe, expect, it } from "vitest";
import { amountText, feeText, formatAmount, fromStroops, splitFee, tidyAmounts, toSdkAmount, toStroops } from "@/lib/stellar/amount";

describe("amount", () => {
  it("parses exact decimals to stroops", () => {
    expect(toStroops("1")).toBe(10_000_000n);
    expect(toStroops("0.0000001")).toBe(1n);
    expect(toStroops("12.5")).toBe(125_000_000n);
    expect(toStroops("999999999999.9999999")).toBe(9_999_999_999_999_999_999n);
  });
  it("rejects unsafe input", () => {
    for (const bad of ["", "-1", "1e5", "0.00000001", "1,000", " ", "01", "abc", "1.", ".5", "1000000000000"]) {
      expect(() => toStroops(bad)).toThrow();
    }
  });
  it("round-trips", () => {
    for (const s of ["0", "1", "0.1", "123.4567891", "5000"]) expect(fromStroops(toStroops(s))).toBe(s);
    expect(toSdkAmount(1n)).toBe("0.0000001");
  });
  it("fee split conserves value and floors the fee", () => {
    for (const [amt, bps] of [[1n, 250], [999n, 250], [10_000_000n, 250], [123_456_789n, 1000], [5n, 0]] as const) {
      const { net, fee } = splitFee(amt, bps);
      expect(net + fee).toBe(amt);
      expect(fee).toBe((amt * BigInt(bps)) / 10_000n);
    }
    expect(() => splitFee(1n, 10_001)).toThrow();
    expect(() => splitFee(-1n, 1)).toThrow();
  });
  it("formats", () => {
    expect(formatAmount("1234567.891", 2)).toBe("1,234,567.89");
    // Formatting something already formatted must not fail (a swap quote of 2,390 USDC once broke the swap form).
    expect(formatAmount("2,390.2871485", 4)).toBe("2,390.2871");
    expect(formatAmount(formatAmount(23_902_871_485n, 7), 4)).toBe("2,390.2871");
    expect(formatAmount("1,234,567", 2)).toBe("1,234,567");
    expect(formatAmount(10_000_000n)).toBe("1");
  });
  it("removes padding zeros from amounts in a sentence", () => {
    expect(tidyAmounts("You received 2.0000000 USDC")).toBe("You received 2 USDC");
    expect(tidyAmounts("You received a 1.5000000 XLM tip")).toBe("You received a 1.5 XLM tip");
    expect(tidyAmounts("requested 1,250.0000000 USDC")).toBe("requested 1,250 USDC");
    expect(tidyAmounts("@a sent 0.0000001 XLM to @b")).toBe("@a sent 0.0000001 XLM to @b");
    expect(tidyAmounts("Network fee up to 0.00100 XLM")).toBe("Network fee up to 0.001 XLM");
  });
  it("leaves every other number alone", () => {
    expect(tidyAmounts('New application for "Logo 2.0"')).toBe('New application for "Logo 2.0"');
    expect(tidyAmounts("bought your post for $2.00")).toBe("bought your post for $2.00");
    expect(tidyAmounts("100 USDC")).toBe("100 USDC");
    expect(tidyAmounts("")).toBe("");
  });
  it("writes network fees short and never understates them", () => {
    expect(feeText(100)).toBe("0.00001");
    expect(feeText(10_000n)).toBe("0.001");
    expect(feeText("12345")).toBe("0.00124");
    expect(feeText(421_300)).toBe("0.04213");
    expect(feeText(10_000_000)).toBe("1");
  });
});

describe("amounts the database returns as numbers", () => {
  // Postgres numeric columns arrive as JSON numbers. Buying a post and locking a job payment both failed on that.
  it("are read exactly", () => {
    expect(toStroops(2)).toBe(20_000_000n);
    expect(toStroops(1.5)).toBe(15_000_000n);
    expect(toStroops(0.1)).toBe(1_000_000n);
    expect(toStroops(49.5)).toBe(495_000_000n);
    expect(toStroops(0.0000001)).toBe(1n);
    expect(toStroops(4000)).toBe(40_000_000_000n);
    expect(toStroops(123456.7654321)).toBe(1_234_567_654_321n);
    expect(amountText(2)).toBe("2");
    expect(amountText(0.1 + 0.2)).toBe("0.3");
    expect(amountText("  4.50 ")).toBe("4.50");
  });
  it("still refuses anything that is not a usable amount", () => {
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY, 1e12]) expect(() => toStroops(bad)).toThrow();
    for (const bad of ["", "abc", "1e5", "-2", "1.23456789"]) expect(() => toStroops(bad)).toThrow();
  });
});
