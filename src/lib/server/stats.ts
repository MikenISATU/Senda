import "server-only";
import { db } from "./supabase";
import type { TractionCounts } from "../traction";

/** The four numbers shown on the landing page. Counts only: no names, amounts or addresses. */
export type Traction = TractionCounts;

type CountQuery = PromiseLike<{ count: number | null; error: { message: string } | null }> & {
  eq(column: string, value: unknown): CountQuery;
  in(column: string, values: readonly unknown[]): CountQuery;
  not(column: string, operator: string, value: unknown): CountQuery;
  abortSignal?(signal: AbortSignal): CountQuery;
};
export type CountClient = { from(table: string): { select(columns: string, options: { count: "exact"; head: true }): CountQuery } };

/** Money that people sent each other: sends, tips and post purchases. Job money is counted under jobs. */
export const PAYMENT_KINDS = ["payment", "tip", "purchase"] as const;

/** Jobs that came to nothing are not counted as jobs. */
export const JOBS_NOT_COUNTED = ["CANCELLED", "REFUNDED"] as const;

/**
 * Counts what has really happened on Senda:
 *  - users: people who finished sign-up and are not banned
 *  - payments: confirmed sends, tips and post purchases
 *  - tips: confirmed tips
 *  - jobs: every job on Senda, whether still open for applications, under way or paid;
 *    jobs that were cancelled or refunded are left out
 * Throws if any one count cannot be read, so a partial or wrong set is never shown.
 */
export async function countTraction(client: CountClient, signal?: AbortSignal): Promise<Traction> {
  const count = (table: string, filter: (q: CountQuery) => CountQuery) => {
    let q = filter(client.from(table).select("id", { count: "exact", head: true }));
    if (signal && q.abortSignal) q = q.abortSignal(signal);
    return q;
  };
  const results = await Promise.all([
    count("profiles", (q) => q.not("onboarded_at", "is", null).eq("is_banned", false)),
    count("tx_intents", (q) => q.eq("status", "confirmed").in("kind", PAYMENT_KINDS)),
    count("tips", (q) => q.eq("status", "confirmed")),
    count("jobs", (q) => q.not("status", "in", `(${JOBS_NOT_COUNTED.join(",")})`)),
  ]);
  const [users, payments, tips, jobs] = results.map((r) => {
    if (r.error) throw new Error(r.error.message);
    if (typeof r.count !== "number" || !Number.isInteger(r.count) || r.count < 0) throw new Error("No count returned");
    return r.count;
  });
  return { users, payments, tips, jobs };
}

/**
 * The counts for the landing page, or null when they cannot be read or there is
 * nobody yet. The page then leaves the section out, so no invented or zero
 * numbers are ever shown.
 */
export async function getTraction(): Promise<Traction | null> {
  try {
    const t = await countTraction(db() as unknown as CountClient, AbortSignal.timeout(5000));
    return t.users > 0 ? t : null;
  } catch {
    return null;
  }
}
