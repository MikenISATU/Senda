import { describe, expect, it } from "vitest";
import { type CountClient, countTraction, PAYMENT_KINDS } from "@/lib/server/stats";
import { formatCount, tractionLines } from "@/lib/traction";

type Call = { table: string; filters: string[] };

/** A stand-in for the database that records each count query and answers from a table of results. */
function fake(answers: Record<string, { count: number | null; error: { message: string } | null }>) {
  const calls: Call[] = [];
  const client = {
    from(table: string) {
      return {
        select(columns: string, options: { count: "exact"; head: true }) {
          const call: Call = { table, filters: [`select:${columns}:${options.count}:${options.head}`] };
          calls.push(call);
          const q = {
            eq(c: string, v: unknown) { call.filters.push(`eq:${c}:${String(v)}`); return q; },
            in(c: string, v: readonly unknown[]) { call.filters.push(`in:${c}:${v.join("|")}`); return q; },
            not(c: string, op: string, v: unknown) { call.filters.push(`not:${c}:${op}:${String(v)}`); return q; },
            then<T>(resolve: (r: { count: number | null; error: { message: string } | null }) => T) { return Promise.resolve(resolve(answers[table])); },
          };
          return q;
        },
      };
    },
  };
  return { client: client as unknown as CountClient, calls };
}

const good = { profiles: { count: 12, error: null }, tx_intents: { count: 40, error: null }, tips: { count: 9, error: null }, jobs: { count: 3, error: null } };

describe("landing page counts", () => {
  it("counts only what really happened, and asks for counts, never rows", async () => {
    const { client, calls } = fake(good);
    expect(await countTraction(client)).toEqual({ users: 12, payments: 40, tips: 9, jobs: 3 });
    const by = Object.fromEntries(calls.map((c) => [c.table, c.filters]));
    for (const f of Object.values(by)) expect(f[0]).toBe("select:id:exact:true");
    // Users: finished sign-up, not banned.
    expect(by.profiles).toEqual(expect.arrayContaining(["not:onboarded_at:is:null", "eq:is_banned:false"]));
    // Payments: confirmed sends, tips and post purchases. No swaps, trustlines, fee payouts or failed ones.
    expect(by.tx_intents).toEqual(expect.arrayContaining(["eq:status:confirmed", "in:kind:payment|tip|purchase"]));
    expect(PAYMENT_KINDS).toEqual(["payment", "tip", "purchase"]);
    expect(by.tips).toContain("eq:status:confirmed");
    // Jobs: every job except the ones that were cancelled or refunded. Open, under way and paid all count.
    expect(by.jobs).toContain("not:status:in:(CANCELLED,REFUNDED)");
    expect(by.jobs.some((f) => f.startsWith("eq:status"))).toBe(false);
    expect(calls).toHaveLength(4);
  });

  it("shows nothing rather than a partial or wrong set", async () => {
    await expect(countTraction(fake({ ...good, tips: { count: null, error: { message: "timeout" } } }).client)).rejects.toThrow("timeout");
    await expect(countTraction(fake({ ...good, jobs: { count: null, error: null } }).client)).rejects.toThrow();
    await expect(countTraction(fake({ ...good, profiles: { count: -1, error: null } }).client)).rejects.toThrow();
    await expect(countTraction(fake({ ...good, tx_intents: { count: 2.5, error: null } }).client)).rejects.toThrow();
  });

  it("writes the four lines in order, with the right word for one and for many", () => {
    const many = tractionLines({ users: 248, payments: 1320, tips: 412, jobs: 37 });
    expect(many.map((l) => `${formatCount(l.value)} ${l.word}`)).toEqual(["248 users.", "1,320 payments.", "412 tips.", "37 jobs."]);
    const one = tractionLines({ users: 1, payments: 1, tips: 1, jobs: 1 });
    expect(one.map((l) => `${l.value} ${l.word}`)).toEqual(["1 user.", "1 payment.", "1 tip.", "1 job."]);
    const none = tractionLines({ users: 5, payments: 0, tips: 0, jobs: 0 });
    expect(none.map((l) => `${l.value} ${l.word}`)).toEqual(["5 users.", "0 payments.", "0 tips.", "0 jobs."]);
  });
});
