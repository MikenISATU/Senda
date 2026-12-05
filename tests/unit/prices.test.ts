import { describe, expect, it } from "vitest";
import { currencies, gapPercent, marketRate, priceToDecimal, valueIn, type PriceSheet } from "@/lib/prices";

// Shaped like a real Reflector testnet reading (prices have 14 decimals, in US dollars).
const sheet: PriceSheet = {
  source: "Reflector", updatedAt: "2026-12-05T12:55:00.000Z", stale: false,
  usd: { XLM: priceToDecimal(10298908821267n, 14), USDC: priceToDecimal(100107970357942n, 14) },
  fiat: { EUR: priceToDecimal(108051001821493n, 14) },
};

describe("oracle prices", () => {
  it("turns an oracle whole number into a decimal without floating point", () => {
    expect(priceToDecimal(10298908821267n, 14)).toBe("0.1029890");
    expect(priceToDecimal(100107970357942n, 14)).toBe("1.0010797");
    expect(priceToDecimal(2_500_000_00000000000000n, 14, 2)).toBe("2500000.00");
    expect(() => priceToDecimal(-1n, 14)).toThrow();
  });

  it("values a balance in dollars and in another currency", () => {
    expect(valueIn(sheet, "XLM", "100")).toBeCloseTo(10.2989, 4);
    expect(valueIn(sheet, "USDC", 10)).toBeCloseTo(10.0108, 4);
    // 100 XLM is about 10.30 dollars, and a euro costs about 1.08 dollars.
    expect(valueIn(sheet, "XLM", "100", "EUR")).toBeCloseTo(10.2989 / 1.08051, 3);
  });

  it("shows nothing instead of a wrong number", () => {
    expect(valueIn(null, "XLM", "1")).toBeNull();
    expect(valueIn({ ...sheet, stale: true }, "XLM", "1")).toBeNull();
    expect(valueIn(sheet, "XLM", "1", "PHP")).toBeNull(); // not listed by the oracle
    expect(valueIn({ ...sheet, usd: {} }, "XLM", "1")).toBeNull();
    expect(valueIn(sheet, "XLM", "abc")).toBeNull();
  });

  it("lists dollars first, then what the oracle offers", () => {
    expect(currencies(sheet)).toEqual(["USD", "EUR"]);
    expect(currencies(null)).toEqual(["USD"]);
  });

  it("compares an exchange price with the market price", () => {
    const market = marketRate(sheet, "XLM", "USDC")!;
    expect(market).toBeCloseTo(0.10288, 4);
    expect(gapPercent(market, market)).toBeCloseTo(0);
    expect(gapPercent(market * 0.95, market)).toBeCloseTo(-5);
    expect(marketRate({ ...sheet, stale: true }, "XLM", "USDC")).toBeNull();
  });
});
