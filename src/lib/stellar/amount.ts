/**
 * Exact decimal <-> stroop conversion. Stellar amounts have 7 decimals.
 * Never use floating point for money.
 */
export const STROOPS_PER_UNIT = 10_000_000n;
const AMOUNT_RE = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,7})?$/;

export class AmountError extends Error {}

/**
 * A number the database handed back (its numeric columns arrive as JSON
 * numbers, not text) written as plain decimal text with up to 7 decimals.
 * Only for amounts small enough for a JavaScript number to hold exactly.
 */
export function amountText(value: string | number): string {
  if (typeof value !== "number") return String(value).trim();
  if (!Number.isFinite(value) || value < 0 || value > 900_000_000) throw new AmountError("Enter an amount with up to 7 decimals.");
  const [w, f = ""] = value.toFixed(7).split(".");
  const frac = f.replace(/0+$/, "");
  return frac ? `${w}.${frac}` : w;
}

/** "12.5" -> 125000000n. Rejects negatives, exponents, >7 decimals, > 1e12. Also takes a number read from the database. */
export function toStroops(amount: string | number): bigint {
  const s = amountText(amount);
  if (!AMOUNT_RE.test(s)) throw new AmountError("Enter an amount with up to 7 decimals.");
  const [whole, frac = ""] = s.split(".");
  return BigInt(whole) * STROOPS_PER_UNIT + BigInt(frac.padEnd(7, "0"));
}

/** 125000000n -> "12.5" */
export function fromStroops(stroops: bigint): string {
  const neg = stroops < 0n;
  const v = neg ? -stroops : stroops;
  const whole = v / STROOPS_PER_UNIT;
  const frac = (v % STROOPS_PER_UNIT).toString().padStart(7, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? "." + frac : ""}`;
}

/** Stellar SDK amount strings ("12.5000000") from stroops. */
export function toSdkAmount(stroops: bigint): string {
  if (stroops <= 0n) throw new AmountError("Amount must be positive.");
  const whole = stroops / STROOPS_PER_UNIT;
  const frac = (stroops % STROOPS_PER_UNIT).toString().padStart(7, "0");
  return `${whole}.${frac}`;
}

/** floor(amount * bps / 10000); fee + net === amount always. */
export function splitFee(stroops: bigint, bps: number): { net: bigint; fee: bigint } {
  if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) throw new AmountError("Invalid fee rate.");
  if (stroops < 0n) throw new AmountError("Negative amount.");
  const fee = (stroops * BigInt(bps)) / 10_000n;
  return { net: stroops - fee, fee };
}

export function formatAmount(value: string | number | bigint, maxDecimals = 2): string {
  // Text that already has thousands separators ("2,390.5") is accepted, so formatting twice is harmless.
  const s = typeof value === "bigint" ? fromStroops(value) : String(value).replace(/,/g, "");
  const [w, f = ""] = s.split(".");
  const wholeFmt = BigInt(w.replace("-", "") || "0").toLocaleString("en-US");
  const frac = f.slice(0, maxDecimals).replace(/0+$/, "");
  return `${w.startsWith("-") ? "-" : ""}${wholeFmt}${frac ? "." + frac : ""}`;
}

/**
 * Removes padding zeros from amounts inside a sentence, so "You received 2.0000000 USDC"
 * reads "You received 2 USDC". Only numbers written right before XLM or USDC are touched.
 */
export function tidyAmounts(text: string): string {
  return text.replace(/(\d[\d,]*)\.(\d+)(?=\s?(?:XLM|USDC)\b)/g, (_m, whole: string, frac: string) => {
    const f = frac.replace(/0+$/, "");
    return f ? `${whole}.${f}` : whole;
  });
}

/** A network fee given in stroops, as short text. Rounded up so the fee is never understated. */
export function feeText(stroops: bigint | number | string): string {
  const xlm = Math.ceil(Number(stroops) / 100) / 100_000;
  return xlm.toFixed(5).replace(/\.?0+$/, "");
}
