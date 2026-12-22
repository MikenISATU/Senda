/** The four real counts shown in "Senda so far" on the landing page. */
export type TractionCounts = { users: number; payments: number; tips: number; jobsPaid: number };

export const formatCount = (n: number) => n.toLocaleString("en-US");

/** The four lines, in order. The word follows the number: "1 user.", "2 users." */
export function tractionLines(c: TractionCounts) {
  return [
    { key: "users", value: c.users, word: c.users === 1 ? "user." : "users.", tone: "text-[#5CE0C4]" },
    { key: "payments", value: c.payments, word: c.payments === 1 ? "payment." : "payments.", tone: "text-[#9DB2FF]" },
    { key: "tips", value: c.tips, word: c.tips === 1 ? "tip." : "tips.", tone: "text-[#5CE0C4]" },
    { key: "jobs", value: c.jobsPaid, word: c.jobsPaid === 1 ? "job paid." : "jobs paid.", tone: "text-[#9DB2FF]" },
  ] as const;
}
