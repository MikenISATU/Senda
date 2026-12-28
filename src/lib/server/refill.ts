import "server-only";
import { Account, Asset, BASE_FEE, Keypair, Memo, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { boughtSince, chooseSwap, pageIsOlderThanADay, planRefill, REFILL_MEMO, type RefillSettings } from "@/lib/refill";
import { getBalances } from "@/lib/stellar/account";
import { fromStroops, toSdkAmount, toStroops } from "@/lib/stellar/amount";
import { asset, horizon, network, txLink } from "@/lib/stellar/network";
import { submitClassic } from "@/lib/stellar/tx";
import { deskAddress } from "./desk";
import { env } from "./env";

/**
 * Daily refill of the test faucet wallet. Test network only.
 *
 * Friendbot (the test network's own faucet) gives 10,000 test XLM to a brand-new account. This makes such an
 * account on the spot, has it buy USDC on the test network's own exchange with delivery straight to the faucet
 * wallet, and then closes it into the faucet wallet, so its remaining XLM lands there too.
 *
 * No key of Senda's is used: the faucet wallet only receives. The only key that signs belongs to the new
 * account. It exists in memory for this one run and is never stored or logged.
 *
 * Limits: USDC is bought only when the wallet is under a set amount, and never more than the daily amount in
 * any 24 hours. That is counted from the network's own records of earlier refills, not from memory.
 */

const FRIENDBOT = "https://friendbot.stellar.org";
/** Friendbot gives 10,000 XLM. An account must keep 1 XLM while it exists, and a little goes on fees. */
const SPENDABLE_XLM = toStroops("9990");
const PAGES = 5;

export type RefillReport = {
  ran: boolean; why: string;
  before?: { usdc: string; xlm: string }; after?: { usdc: string; xlm: string };
  boughtUsdc?: string; hash?: string; link?: string; error?: string;
};

export function refillSettings(): RefillSettings {
  const e = env();
  return { belowUsdc: toStroops(e.FAUCET_REFILL_BELOW_USDC.toFixed(7)), dailyUsdc: toStroops(e.FAUCET_REFILL_DAILY_USDC.toFixed(7)), belowXlm: toStroops(e.FAUCET_REFILL_BELOW_XLM.toFixed(7)) };
}

/** USDC that earlier refills brought in during the last 24 hours, read from the wallet's payment records. */
async function boughtToday(wallet: string, nowMs: number): Promise<bigint> {
  const issuer = network().usdcIssuer;
  let sum = 0n;
  let page = await horizon().payments().forAccount(wallet).order("desc").limit(200).join("transactions").call();
  for (let i = 0; i < PAGES; i++) {
    const records = page.records as unknown as Record<string, unknown>[];
    sum += boughtSince(records, wallet, issuer, nowMs);
    if (records.length < 200 || pageIsOlderThanADay(records, nowMs)) return sum;
    page = await page.next();
  }
  // More than a thousand payments in a day and still not at the end: the count cannot be trusted, so buy nothing.
  throw new Error("Too many payments today to count earlier refills. Nothing was bought.");
}

async function friendbot(address: string) {
  const res = await fetch(`${FRIENDBOT}/?addr=${encodeURIComponent(address)}`, { cache: "no-store", signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error("Friendbot did not answer. Nothing was changed.");
}

type PathRecord = { source_amount: string; destination_amount: string; path: { asset_type: string; asset_code?: string; asset_issuer?: string }[] };
/** The cheapest way to pay for a fixed amount ("low"), or the one that pays out most for a fixed spend ("high"). */
function best(records: PathRecord[], field: "source_amount" | "destination_amount", pick: "low" | "high"): { amount: bigint; path: Asset[] } | null {
  const sorted = records.map((r) => ({ r, v: toStroops(r[field]) })).filter((x) => x.v > 0n).sort((a, b) => (a.v < b.v ? -1 : a.v > b.v ? 1 : 0));
  const hit = pick === "low" ? sorted[0] : sorted[sorted.length - 1];
  if (!hit) return null;
  return { amount: hit.v, path: hit.r.path.map((p) => (p.asset_type === "native" ? Asset.native() : new Asset(p.asset_code!, p.asset_issuer!))) };
}

/**
 * Refills one wallet by the given rules. `wallet` must already exist and be able to hold USDC.
 * Split from refillTreasury() so it can be tried against a throw-away wallet on the test network.
 */
export async function refillWallet(wallet: string, s: RefillSettings): Promise<RefillReport> {
  const n = network();
  // Checked twice on purpose: the setting and the network's own name.
  if (!n.isTestnet || n.passphrase !== Networks.TESTNET) return { ran: false, why: "The refill only runs on the test network." };
  const usdc = asset("USDC");
  const b = await getBalances(wallet);
  if (!b.exists) return { ran: false, why: "The faucet wallet does not exist on the test network yet." };
  if (b.usdc === null) return { ran: false, why: "The faucet wallet cannot hold USDC yet (no trustline)." };
  const before = { usdc: b.usdc, xlm: b.xlmAvailable };
  const have = { usdc: toStroops(b.usdc), xlm: toStroops(b.xlmAvailable) };
  // Earlier refills only matter when USDC is low enough to buy at all.
  const plan = planRefill({ ...have, boughtToday: have.usdc < s.belowUsdc ? await boughtToday(wallet, Date.now()) : 0n }, s);
  if (plan.buyUsdc <= 0n && !plan.topUpXlm) return { ran: false, why: plan.why, before };

  const temp = Keypair.random();
  await friendbot(temp.publicKey());

  let swap = null;
  let path: Asset[] = [];
  if (plan.buyUsdc > 0n) {
    const [cost, forAll] = await Promise.all([
      horizon().strictReceivePaths([Asset.native()], usdc, fromStroops(plan.buyUsdc)).call().then((p) => best(p.records as unknown as PathRecord[], "source_amount", "low")).catch(() => null),
      horizon().strictSendPaths(Asset.native(), fromStroops(SPENDABLE_XLM), [usdc]).call().then((p) => best(p.records as unknown as PathRecord[], "destination_amount", "high")).catch(() => null),
    ]);
    swap = chooseSwap(plan.buyUsdc, SPENDABLE_XLM, { costXlm: cost?.amount ?? null, forBudgetUsdc: forAll?.amount ?? null });
    path = (swap?.kind === "receive" ? cost?.path : forAll?.path) ?? [];
  }

  /** One transaction: the swap (when there is one), then the new account is closed into the wallet. */
  const send = async (withSwap: boolean) => {
    const src = await horizon().loadAccount(temp.publicKey());
    const tx = new TransactionBuilder(new Account(src.accountId(), src.sequenceNumber()), { fee: String(Number(BASE_FEE) * 10), networkPassphrase: n.passphrase }).setTimeout(120).addMemo(Memo.text(REFILL_MEMO));
    if (withSwap && swap?.kind === "receive") tx.addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: toSdkAmount(swap.maxXlm), destination: wallet, destAsset: usdc, destAmount: toSdkAmount(swap.usdc), path }));
    if (withSwap && swap?.kind === "send") tx.addOperation(Operation.pathPaymentStrictSend({ sendAsset: Asset.native(), sendAmount: toSdkAmount(swap.xlm), destination: wallet, destAsset: usdc, destMin: toSdkAmount(swap.minUsdc), path }));
    tx.addOperation(Operation.accountMerge({ destination: wallet }));
    const built = tx.build();
    built.sign(temp);
    return submitClassic(built);
  };

  let r = await send(!!swap);
  let swapped = !!swap && r.status === "confirmed";
  let note = swap || plan.buyUsdc <= 0n ? plan.why : "The test exchange had no usable offer for USDC, so only XLM was added.";
  if (swap && r.status === "failed") {
    // The price moved past the limit. Do not leave the XLM behind: close the account into the wallet without the swap.
    note = `The USDC swap did not go through (${r.error}). XLM was added instead.`;
    r = await send(false);
    swapped = false;
  }
  if (r.status === "failed") return { ran: false, why: "The refill did not go through. Nothing was added.", before, error: r.error, hash: r.hash };

  const a = await getBalances(wallet).catch(() => null);
  const after = a?.exists && a.usdc !== null ? { usdc: a.usdc, xlm: a.xlmAvailable } : undefined;
  const bought = swapped && after ? toStroops(after.usdc) - have.usdc : 0n;
  return { ran: true, why: r.status === "pending" ? `${note} Sent, not confirmed yet.` : note, before, after, boughtUsdc: fromStroops(bought > 0n ? bought : 0n), hash: r.hash, link: txLink(r.hash) };
}

/** The scheduled job: refills the faucet wallet when it is switched on and set up. */
export async function refillTreasury(): Promise<RefillReport> {
  if (!env().FAUCET_REFILL_ENABLED) return { ran: false, why: "The refill is switched off (FAUCET_REFILL_ENABLED)." };
  if (!network().isTestnet) return { ran: false, why: "The refill only runs on the test network." };
  const wallet = deskAddress();
  if (!wallet) return { ran: false, why: "The faucet wallet is not set up (TREASURY_PUBLIC_ADDRESS)." };
  return refillWallet(wallet, refillSettings());
}
