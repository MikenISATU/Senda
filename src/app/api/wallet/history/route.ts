import { NextRequest } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { env } from "@/lib/server/env";
import { ok, route } from "@/lib/server/http";
import { db } from "@/lib/server/supabase";
import { getPaymentHistory } from "@/lib/stellar/account";
import { network } from "@/lib/stellar/network";

/** What a Senda action is called in the activity list, for the person who paid and the person who was paid. */
const WHAT: Record<string, { out: string; in: string }> = {
  payment: { out: "Payment", in: "Payment" },
  tip: { out: "Tip", in: "Tip" },
  purchase: { out: "Post purchase", in: "Post sale" },
  escrow_fund: { out: "Job payment locked", in: "Job payment" },
  escrow_action: { out: "Job payment", in: "Job payment" },
  milestone_escrow: { out: "Milestone job", in: "Milestone payment" },
  earn_supply: { out: "Savings deposit", in: "Savings" },
  earn_withdraw: { out: "Savings", in: "Savings withdrawal" },
};

/**
 * Authoritative history straight from Horizon: plain payments, swaps and money moved
 * by contract calls (sends, tips, post purchases, job payments). Rows are labelled
 * with known Senda users and with what the payment was for.
 */
export const GET = route(async (req: NextRequest) => {
  const c = await requireUser(req);
  if (!c.wallet) return ok({ items: [] });
  const cursor = req.nextUrl.searchParams.get("cursor") ?? undefined;
  const page = await getPaymentHistory(c.wallet, 25, cursor);

  const addrs = [...new Set(page.items.map((i) => i.counterparty).filter((a): a is string => !!a && a.startsWith("G")))];
  const names: Record<string, string> = {};
  if (addrs.length) {
    const { data } = await db().from("linked_wallets").select("address, profiles!inner(username)").in("address", addrs);
    for (const r of (data ?? []) as unknown as { address: string; profiles: { username: string | null } }[]) if (r.profiles.username) names[r.address] = r.profiles.username;
  }

  // What each contract payment was for, from Senda's own record of the transaction. Best effort: history still loads without it.
  const kinds: Record<string, string> = {};
  const hashes = [...new Set(page.items.filter((i) => i.type === "contract").map((i) => i.txHash))];
  if (hashes.length) {
    const { data } = await db().from("tx_intents").select("tx_hash, kind").in("tx_hash", hashes).eq("status", "confirmed");
    for (const r of (data ?? []) as { tx_hash: string; kind: string }[]) kinds[r.tx_hash] = r.kind;
  }
  const e = env();
  const contractName = (address: string | null) =>
    !address || !address.startsWith("C") ? null
    : address === e.SOROBAN_JOB_ESCROW_CONTRACT_ID ? "Job escrow"
    : address === e.SOROBAN_FEE_SPLITTER_CONTRACT_ID ? "Senda fees"
    : "Escrow";

  const explorer = network().explorer;
  return ok({
    items: page.items.map((i) => ({
      ...i,
      counterpartyUsername: i.counterparty ? names[i.counterparty] ?? null : null,
      counterpartyLabel: contractName(i.counterparty),
      label: i.type === "contract" ? (WHAT[kinds[i.txHash]]?.[i.direction] ?? (i.counterparty?.startsWith("C") ? "Job payment" : "Payment")) : null,
      explorerUrl: `${explorer}/tx/${i.txHash}`,
    })),
    next: page.next ?? null,
  });
});
