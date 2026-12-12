import { describe, expect, it } from "vitest";
import { historyFromRecords } from "@/lib/stellar/account";

const ME = "GME";
const FRIEND = "GFRIEND";
const TREASURY = "GTREASURY";
const COMMUNITY = "GCOMMUNITY";
const ESCROW = "CESCROW";
const ISSUER = "GISSUER";
const usdc = { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: ISSUER };
const xlm = { asset_type: "native" };
const op = (id: string, extra: Record<string, unknown>) => ({ id, transaction_hash: `tx${id}`, created_at: "2026-12-12T00:00:00Z", ...extra });
const call = (id: string, changes: Record<string, unknown>[], ok = true) => op(id, { type: "invoke_host_function", transaction_successful: ok, asset_balance_changes: changes });
const move = (asset: Record<string, string>, from: string, to: string, amount: string) => ({ ...asset, type: "transfer", from, to, amount });

describe("wallet activity from Horizon records", () => {
  it("shows a send through the fee contract as one row for the payer, fee included", () => {
    const rows = historyFromRecords([call("1", [move(xlm, ME, FRIEND, "9.9500000"), move(xlm, ME, TREASURY, "0.0400000"), move(xlm, ME, COMMUNITY, "0.0100000")])], ME, ISSUER);
    expect(rows).toEqual([{ id: "1", txHash: "tx1", createdAt: "2026-12-12T00:00:00Z", type: "contract", direction: "out", asset: "XLM", amount: "10.0000000", counterparty: FRIEND }]);
  });
  it("shows the same payment as money in for the person paid", () => {
    const rows = historyFromRecords([call("1", [move(usdc, FRIEND, ME, "0.9750000"), move(usdc, FRIEND, TREASURY, "0.0200000"), move(usdc, FRIEND, COMMUNITY, "0.0050000")])], ME, ISSUER);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: "contract", direction: "in", asset: "USDC", amount: "0.9750000", counterparty: FRIEND });
  });
  it("shows locking a job payment and being paid from the escrow", () => {
    const rows = historyFromRecords([call("2", [move(usdc, ME, ESCROW, "50.0000000")]), call("3", [move(usdc, ESCROW, ME, "48.7500000"), move(usdc, ESCROW, TREASURY, "1.2500000")])], ME, ISSUER);
    expect(rows.map((r) => [r.direction, r.amount, r.counterparty])).toEqual([["out", "50.0000000", ESCROW], ["in", "48.7500000", ESCROW]]);
  });
  it("ignores contract calls that failed, moved nothing for this wallet, or only passed money through", () => {
    const rows = historyFromRecords([
      call("4", [move(xlm, ME, FRIEND, "5.0000000")], false),
      call("5", [move(xlm, FRIEND, TREASURY, "1.0000000")]),
      call("6", [move(xlm, FRIEND, ME, "2.0000000"), move(xlm, ME, TREASURY, "2.0000000")]),
      call("7", []),
      op("8", { type: "invoke_host_function", transaction_successful: true }),
    ], ME, ISSUER);
    expect(rows).toEqual([]);
  });
  it("gives one row per currency when a call moves two of them", () => {
    const rows = historyFromRecords([call("9", [move(xlm, ME, ESCROW, "10.0000000"), move(usdc, ESCROW, ME, "1.0000000")])], ME, ISSUER);
    expect(rows.map((r) => [r.id, r.direction, r.asset])).toEqual([["9", "out", "XLM"], ["9-USDC", "in", "USDC"]]);
  });
  it("keeps plain payments, wallet creation and swaps as before", () => {
    const rows = historyFromRecords([
      op("10", { type: "payment", from: FRIEND, to: ME, amount: "3.0000000", ...xlm }),
      op("11", { type: "create_account", account: ME, funder: TREASURY, starting_balance: "5.0000000" }),
      op("12", { type: "path_payment_strict_send", from: ME, to: ME, amount: "1.2000000", ...usdc, source_asset_type: "native", source_amount: "10.0000000" }),
    ], ME, ISSUER);
    expect(rows.map((r) => [r.type, r.direction, r.asset, r.counterparty])).toEqual([
      ["payment", "in", "XLM", FRIEND],
      ["create_account", "in", "XLM", TREASURY],
      ["swap", "in", "USDC", null],
    ]);
    expect(rows[2].paid).toBe("10 XLM");
  });
});
