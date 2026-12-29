#!/usr/bin/env node
// Live proof on TESTNET for creator_pay and handle_registry, recorded in the manifest:
//   1. a post with three co-creators (50/30/20) is listed and bought, and every balance is checked;
//   2. a post with five co-creators (the most allowed) is listed and bought;
//   3. a handle is claimed and resolved, and a second claim for it is refused.
// Every account used here is a throw-away test account made on the spot and funded by Friendbot.
// Their keys are kept by the Stellar CLI outside this repo and hold only test XLM.
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { latestManifest, loadEnv, stellar, step, txHashFrom } from "./lib.mjs";

const env = loadEnv();
if ((env.STELLAR_NETWORK || "testnet") !== "testnet") {
  console.error("This script runs on TESTNET only.");
  process.exit(1);
}
const m = latestManifest("testnet");
const pay = m?.data.contracts?.creator_pay?.contractId;
const registry = m?.data.contracts?.handle_registry?.contractId;
if (!pay || !registry) {
  console.error("The newest testnet manifest has no creator_pay and handle_registry. Run deploy-creators-testnet.mjs first.");
  process.exit(1);
}
const XLM = stellar(["contract", "id", "asset", "--asset", "native", "--network", "testnet"]).stdout;
const splitter = m.data.contracts.creator_pay.constructor.fee_splitter;
const RUN = Date.now().toString(36);
const HANDLE = env.DEMO_HANDLE || `demo_${RUN}`;
const tx = (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
const xlm = (stroops) => (Number(stroops) / 1e7).toFixed(7);

function account(role) {
  const name = `senda-demo-${role}-${RUN}`;
  stellar(["keys", "generate", name, "--network", "testnet", "--fund"]);
  const address = stellar(["keys", "address", name]).stdout;
  console.log(`${role.padEnd(13)} ${address}`);
  return { name, address };
}
/** Sends a contract call signed by `who`. Returns { result, hash }. */
function send(who, id, fn, args) {
  const r = stellar(["contract", "invoke", "--id", id, "--source", who.name, "--network", "testnet", "--", fn, ...args]);
  const hash = txHashFrom(r.stderr);
  if (!hash) throw new Error(`No transaction hash for ${fn}:\n${r.stderr}`);
  return { result: r.stdout.replace(/^"|"$/g, ""), hash };
}
/** Asks the network what a call would do, without sending it. */
function ask(who, id, fn, args, opts = {}) {
  const r = stellar(["contract", "invoke", "--id", id, "--source", who.name, "--network", "testnet", "--send=no", "--", fn, ...args], opts);
  return opts.allowFail ? r : r.stdout.replace(/^"|"$/g, "");
}
const balance = (who, address) => BigInt(ask(who, XLM, "balance", ["--id", address]));
function expect(what, got, want) {
  const ok = String(got) === String(want);
  console.log(`${ok ? "ok  " : "FAIL"} ${what}: ${got}${ok ? "" : ` (expected ${want})`}`);
  if (!ok) process.exitCode = 1;
  return ok;
}

step("Making throw-away test accounts (Friendbot)");
const writer = account("writer");
const photographer = account("photographer");
const editor = account("editor");
const buyer = account("buyer");
const claimer = account("handle-owner");
const rival = account("rival");

const cfg = JSON.parse(ask(buyer, splitter, "get_config", []));
const shares = JSON.parse(ask(buyer, splitter, "get_shares", []));
const feeBps = BigInt(cfg.platform_fee_bps);
console.log(`fee splitter ${splitter}: ${cfg.platform_fee_bps} bps on sales, shared ${shares.map((s) => `${s.bps / 100}%`).join(" / ")}`);

// ───────────────────────── 1. split purchase, three co-creators ─────────────────────────
step("Listing a 10 XLM post shared 50 / 30 / 20");
const PRICE = 100_000_000n;
const splits = [
  { to: writer.address, bps: 5000 },
  { to: photographer.address, bps: 3000 },
  { to: editor.address, bps: 2000 },
];
const listed = send(writer, pay, "list_post", [
  "--creator", writer.address, "--salt", randomBytes(32).toString("hex"), "--token", XLM, "--price", PRICE.toString(), "--splits", JSON.stringify(splits),
]);
const postId = listed.result;
console.log(`post ${postId}\nlist_post ${tx(listed.hash)}`);
expect("buyer has access before paying", ask(buyer, pay, "has_access", ["--post_id", postId, "--user", buyer.address]), "false");

step("Buying it");
const people = [writer, photographer, editor];
const watched = [...people.map((p) => p.address), ...shares.map((s) => s.to)];
const before = watched.map((a) => balance(buyer, a));
const bought = send(buyer, pay, "purchase", ["--buyer", buyer.address, "--post_id", postId]);
const after = watched.map((a) => balance(buyer, a));
const gained = after.map((b, i) => b - before[i]);
console.log(`purchase ${tx(bought.hash)}`);
const parts = splits.map((s) => (PRICE * BigInt(s.bps)) / 10_000n);
const fees = parts.map((p) => (p * feeBps) / 10_000n);
const totalFee = fees.reduce((a, b) => a + b, 0n);
expect("fee returned by purchase (stroops)", bought.result, totalFee);
["writer 50%", "photographer 30%", "editor 20%"].forEach((label, i) => expect(`${label} received XLM`, xlm(gained[i]), xlm(parts[i] - fees[i])));
// Each fee is split by the splitter's shares; the last recipient gets the remainder.
const feeTo = shares.map(() => 0n);
for (const f of fees) {
  let left = f;
  shares.forEach((s, i) => {
    const cut = i === shares.length - 1 ? left : (f * BigInt(s.bps)) / 10_000n;
    left -= cut;
    feeTo[i] += cut;
  });
}
shares.forEach((s, i) => expect(`fee recipient ${s.to.slice(0, 6)} (${s.bps / 100}%) received XLM`, xlm(gained[3 + i]), xlm(feeTo[i])));
expect("everything received adds up to the price (XLM)", xlm(gained.reduce((a, b) => a + b, 0n)), xlm(PRICE));
expect("creator_pay holds (stroops)", balance(buyer, pay), 0n);
expect("buyer has access after paying", ask(buyer, pay, "has_access", ["--post_id", postId, "--user", buyer.address]), "true");
expect("a stranger has access", ask(buyer, pay, "has_access", ["--post_id", postId, "--user", rival.address]), "false");
const again = ask(buyer, pay, "purchase", ["--buyer", buyer.address, "--post_id", postId], { allowFail: true });
expect("buying the same post twice is refused (error 7, AlreadyOwned)", again.status !== 0 && /#7\b/.test(again.stderr), true);

// ───────────────────────── 2. five co-creators, the most allowed ─────────────────────────
step("Listing and buying a post shared between five people");
const five = [writer, photographer, editor, claimer, rival].map((p) => ({ to: p.address, bps: 2000 }));
const listed5 = send(writer, pay, "list_post", [
  "--creator", writer.address, "--salt", randomBytes(32).toString("hex"), "--token", XLM, "--price", "50000000", "--splits", JSON.stringify(five),
]);
const bought5 = send(buyer, pay, "purchase", ["--buyer", buyer.address, "--post_id", listed5.result]);
console.log(`list_post ${tx(listed5.hash)}\npurchase  ${tx(bought5.hash)}`);
expect("five-way purchase fee (stroops)", bought5.result, (10_000_000n * feeBps) / 10_000n * 5n);

// ───────────────────────── 3. handle claim ─────────────────────────
step(`Claiming the handle "${HANDLE}"`);
expect("resolves before the claim", ask(claimer, registry, "resolve", ["--handle", HANDLE]), "null");
const claimed = send(claimer, registry, "claim", ["--owner", claimer.address, "--handle", HANDLE]);
console.log(`claim ${tx(claimed.hash)}`);
expect("resolve", ask(claimer, registry, "resolve", ["--handle", HANDLE]), claimer.address);
expect("owner_of", ask(claimer, registry, "owner_of", ["--handle", HANDLE]), claimer.address);
expect("handle_of the owner", ask(claimer, registry, "handle_of", ["--owner", claimer.address]), HANDLE);
const second = ask(rival, registry, "claim", ["--owner", rival.address, "--handle", HANDLE], { allowFail: true });
expect("a second claim for it is refused (error 2, HandleTaken)", second.status !== 0 && /#2\b/.test(second.stderr), true);
const reserved = ask(rival, registry, "claim", ["--owner", rival.address, "--handle", "senda"], { allowFail: true });
expect('claiming the reserved name "senda" is refused (error 3, HandleReserved)', reserved.status !== 0 && /#3\b/.test(reserved.stderr), true);

if (process.exitCode) {
  console.error("\nA check failed. The manifest was not changed.");
  process.exit(1);
}
const data = JSON.parse(readFileSync(m.path, "utf8"));
data.liveChecks = {
  ranAt: new Date().toISOString(),
  note: "All accounts below are throw-away testnet accounts funded by Friendbot.",
  splitPurchase10Xlm: {
    postId, listTx: listed.hash, purchaseTx: bought.hash, explorer: tx(bought.hash),
    price: xlm(PRICE), feeBps: Number(feeBps), feeReturned: bought.result, buyer: buyer.address,
    received: {
      writer50: { address: writer.address, got: xlm(gained[0]) },
      photographer30: { address: photographer.address, got: xlm(gained[1]) },
      editor20: { address: editor.address, got: xlm(gained[2]) },
      feeRecipients: shares.map((s, i) => ({ address: s.to, shareBps: s.bps, got: xlm(gained[3 + i]) })),
    },
    creatorPayBalanceAfter: "0.0000000", buyerHasAccess: true, secondPurchaseRefused: "Error #7 AlreadyOwned",
  },
  fiveWayPurchase5Xlm: { postId: listed5.result, listTx: listed5.hash, purchaseTx: bought5.hash, explorer: tx(bought5.hash), feeReturned: bought5.result },
  handleClaim: {
    handle: HANDLE, claimTx: claimed.hash, explorer: tx(claimed.hash), owner: claimer.address, resolvesTo: claimer.address,
    secondClaimRefused: "Error #2 HandleTaken", reservedNameRefused: "Error #3 HandleReserved",
  },
};
writeFileSync(m.path, JSON.stringify(data, null, 2) + "\n");
step("All checks passed");
console.log(`Recorded in ${m.path}`);
