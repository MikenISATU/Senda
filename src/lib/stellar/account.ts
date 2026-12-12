import "server-only";
import { NotFoundError } from "@stellar/stellar-sdk";
import { fromStroops, toStroops } from "./amount";
import { horizon, network, type AssetCode } from "./network";

export type Balances = {
  exists: boolean;
  xlm: string;
  usdc: string | null; // null = no USDC trustline
  xlmAvailable: string; // after minimum reserve
  subentries: number;
};

export async function loadAccountOrNull(address: string) {
  try {
    return await horizon().loadAccount(address);
  } catch (e) {
    if (e instanceof NotFoundError || (e as { response?: { status?: number } })?.response?.status === 404) return null;
    throw e;
  }
}

/** Live balances straight from Horizon. Never cached as authority. */
export async function getBalances(address: string): Promise<Balances> {
  const acct = await loadAccountOrNull(address);
  if (!acct) return { exists: false, xlm: "0", usdc: null, xlmAvailable: "0", subentries: 0 };
  const issuer = network().usdcIssuer;
  let xlm = "0";
  let usdc: string | null = null;
  let sellingLiabilities = "0";
  for (const b of acct.balances) {
    if (b.asset_type === "native") {
      xlm = b.balance;
      sellingLiabilities = b.selling_liabilities ?? "0";
    } else if ("asset_code" in b && b.asset_code === "USDC" && b.asset_issuer === issuer) {
      usdc = b.balance;
    }
  }
  // Minimum balance = (2 + subentries + sponsoring - sponsored) * 0.5 XLM.
  const subentries = acct.subentry_count;
  const sponsoring = Number(acct.num_sponsoring ?? 0);
  const sponsored = Number(acct.num_sponsored ?? 0);
  const reserve = BigInt(2 + subentries + sponsoring - sponsored) * 5_000_000n;
  const avail = toStroops(trim7(xlm)) - reserve - toStroops(trim7(sellingLiabilities));
  return { exists: true, xlm, usdc, xlmAvailable: fromStroops(avail > 0n ? avail : 0n), subentries };
}

function trim7(v: string) {
  const [w, f = ""] = v.split(".");
  return f ? `${w}.${f.slice(0, 7)}` : w;
}

export async function hasTrustline(address: string, code: AssetCode) {
  if (code === "XLM") return true;
  const b = await getBalances(address);
  return b.usdc !== null;
}

export type HistoryItem = {
  id: string;
  txHash: string;
  createdAt: string;
  direction: "in" | "out";
  type: string;
  asset: AssetCode | string;
  amount: string;
  counterparty: string | null;
  /** For a swap inside the wallet: what was paid, e.g. "10 XLM". */
  paid?: string;
};
// `type` is "payment", "create_account", "swap", a path payment, or "contract" for money moved by a contract call.

type BalanceChange = { type?: string; from?: string; to?: string; amount?: string; asset_type?: string; asset_code?: string; asset_issuer?: string };

/** "9.7500000" -> stroops, without rounding. Horizon always sends at most 7 decimals. */
function horizonStroops(amount: string | undefined): bigint {
  const [w = "0", f = ""] = String(amount ?? "0").split(".");
  if (!/^\d+$/.test(w) || !/^\d*$/.test(f)) return 0n;
  return BigInt(w) * 10_000_000n + BigInt(f.padEnd(7, "0").slice(0, 7));
}
function plain(stroops: bigint): string {
  const s = (stroops < 0n ? -stroops : stroops).toString().padStart(8, "0");
  return `${s.slice(0, -7)}.${s.slice(-7)}`;
}

/**
 * Turns Horizon "payments" records into wallet activity for one address.
 *
 * Besides plain payments this covers money moved by a contract call. Sends, tips,
 * post purchases and job payments all go through a contract, and Horizon lists
 * those as `invoke_host_function` records whose `asset_balance_changes` say who
 * paid whom. Each such record becomes one row per currency: the net amount that
 * left or reached this wallet, with the main other party.
 */
export function historyFromRecords(records: Record<string, unknown>[], address: string, issuer: string): HistoryItem[] {
  const items: HistoryItem[] = [];
  const codeOf = (type?: string, code?: string, iss?: string) => (type === "native" ? "XLM" : code === "USDC" && iss === issuer ? "USDC" : code ?? "OTHER");
  for (const r of records) {
    const rec = r as Record<string, string>;
    const type = rec.type;
    const base = { txHash: rec.transaction_hash, createdAt: rec.created_at };
    const assetCode = codeOf(rec.asset_type, rec.asset_code, rec.asset_issuer);
    if (type === "create_account") {
      items.push({
        id: rec.id, ...base, type,
        direction: rec.account === address ? "in" : "out", asset: "XLM", amount: rec.starting_balance,
        counterparty: rec.account === address ? rec.funder : rec.account,
      });
    } else if (type?.startsWith("path_payment") && rec.from === address && rec.to === address) {
      // The user swapped one currency for another inside their own wallet.
      const paidCode = codeOf(rec.source_asset_type, rec.source_asset_code, rec.source_asset_issuer);
      items.push({
        id: rec.id, ...base, type: "swap",
        direction: "in", asset: assetCode, amount: rec.amount, counterparty: null,
        paid: `${Number(rec.source_amount)} ${paidCode}`,
      });
    } else if (type === "payment" || type?.startsWith("path_payment")) {
      const incoming = rec.to === address;
      items.push({
        id: rec.id, ...base, type,
        direction: incoming ? "in" : "out", asset: assetCode, amount: rec.amount,
        counterparty: incoming ? rec.from : rec.to,
      });
    } else if (type === "invoke_host_function") {
      if ((r as { transaction_successful?: boolean }).transaction_successful === false) continue;
      const changes = ((r as { asset_balance_changes?: BalanceChange[] }).asset_balance_changes ?? []).filter((c) => c && typeof c === "object");
      // Net movement per currency, and who the money mostly went to or came from.
      const per = new Map<string, { net: bigint; sentTo: Map<string, bigint>; gotFrom: Map<string, bigint> }>();
      for (const c of changes) {
        const amt = horizonStroops(c.amount);
        if (amt <= 0n) continue;
        const code = codeOf(c.asset_type, c.asset_code, c.asset_issuer);
        const row = per.get(code) ?? { net: 0n, sentTo: new Map(), gotFrom: new Map() };
        if (c.from === address && c.to !== address) { row.net -= amt; if (c.to) row.sentTo.set(c.to, (row.sentTo.get(c.to) ?? 0n) + amt); }
        else if (c.to === address && c.from !== address) { row.net += amt; if (c.from) row.gotFrom.set(c.from, (row.gotFrom.get(c.from) ?? 0n) + amt); }
        else continue;
        per.set(code, row);
      }
      let n = 0;
      for (const [code, row] of per) {
        if (row.net === 0n) continue;
        const incoming = row.net > 0n;
        const others = [...(incoming ? row.gotFrom : row.sentTo)].sort((x, y) => (y[1] > x[1] ? 1 : y[1] < x[1] ? -1 : 0));
        items.push({
          id: n++ === 0 ? rec.id : `${rec.id}-${code}`, ...base, type: "contract",
          direction: incoming ? "in" : "out", asset: code, amount: plain(row.net),
          counterparty: others[0]?.[0] ?? null,
        });
      }
    }
  }
  return items;
}

/** Payment-like operations for an account (newest first), including money moved by contract calls. */
export async function getPaymentHistory(address: string, limit = 30, cursor?: string): Promise<{ items: HistoryItem[]; next?: string }> {
  let q = horizon().payments().forAccount(address).order("desc").limit(limit);
  if (cursor) q = q.cursor(cursor);
  try {
    const page = await q.call();
    const last = page.records[page.records.length - 1];
    return { items: historyFromRecords(page.records as unknown as Record<string, unknown>[], address, network().usdcIssuer), next: last?.paging_token };
  } catch (e) {
    if ((e as { response?: { status?: number } })?.response?.status === 404) return { items: [] };
    throw e;
  }
}
