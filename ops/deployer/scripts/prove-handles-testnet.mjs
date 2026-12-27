#!/usr/bin/env node
// Live proof on TESTNET for handle_registry, recorded in the newest manifest:
//   1. a handle is claimed and resolved, and a second claim for it is refused;
//   2. a handle is renamed with update: the new name pays its owner, the old name is locked,
//      and a second rename straight away is refused (7 days between renames);
//   3. the renamed handle is handed to another account, with both of them signing;
//   4. it is given up, and cannot be claimed again for 30 days.
// Every account used here is a throw-away test account made on the spot and funded by Friendbot.
// Their keys are kept by the Stellar CLI outside this repo and hold only test XLM.
import { readFileSync, writeFileSync } from "node:fs";
import { latestManifest, loadEnv, stellar, step, txHashFrom } from "./lib.mjs";

const env = loadEnv();
if ((env.STELLAR_NETWORK || "testnet") !== "testnet") {
  console.error("This script runs on TESTNET only.");
  process.exit(1);
}
const m = latestManifest("testnet");
const registry = m?.data.contracts?.handle_registry?.contractId;
if (!registry) {
  console.error("The newest testnet manifest has no handle_registry. Deploy it first.");
  process.exit(1);
}
const RUN = Date.now().toString(36);
const HANDLE = env.DEMO_HANDLE || `demo_${RUN}`;
const OLD = `old_${RUN}`;
const NEW = `new_${RUN}`;
const tx = (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`;

function account(role) {
  const name = `senda-demo-${role}-${RUN}`;
  stellar(["keys", "generate", name, "--network", "testnet", "--fund"]);
  const address = stellar(["keys", "address", name]).stdout;
  console.log(`${role.padEnd(13)} ${address}`);
  return { name, address };
}
/** Sends a contract call signed by `who`. Returns its transaction hash. */
function send(who, fn, args) {
  const r = stellar(["contract", "invoke", "--id", registry, "--source", who.name, "--network", "testnet", "--", fn, ...args]);
  const hash = txHashFrom(r.stderr);
  if (!hash) throw new Error(`No transaction hash for ${fn}:\n${r.stderr}`);
  console.log(`${fn.padEnd(8)} ${tx(hash)}`);
  return hash;
}
/** Asks the network what a call would do, without sending it. */
function ask(who, fn, args, opts = {}) {
  const r = stellar(["contract", "invoke", "--id", registry, "--source", who.name, "--network", "testnet", "--send=no", "--", fn, ...args], opts);
  return opts.allowFail ? r : r.stdout.replace(/^"|"$/g, "");
}
function expect(what, got, want) {
  const ok = String(got) === String(want);
  console.log(`${ok ? "ok  " : "FAIL"} ${what}: ${got}${ok ? "" : ` (expected ${want})`}`);
  if (!ok) process.exitCode = 1;
  return ok;
}
// A dry run answers what a call would do if everyone it needs had signed, so it cannot show a call
// failing for a missing signature. Who may sign each call is proven by the contract tests
// (update_is_owner_only, transfer_needs_both_signatures, release_is_owner_only). What a dry run does
// show is every refusal the contract makes by its own rules, which is what the checks below use.
/** True when the network would refuse the call with this contract error. */
const refusedWith = (code, who, fn, args) => {
  const r = ask(who, fn, args, { allowFail: true });
  return r.status !== 0 && new RegExp(`#${code}\\b`).test(r.stderr);
};

step("Making throw-away test accounts (Friendbot)");
const claimer = account("handle-owner");
const renamer = account("renamer");
const receiver = account("receiver");
const rival = account("rival");
console.log(`registry      ${registry}`);

// ───────────────────────── 1. claim ─────────────────────────
step(`Claiming the handle "${HANDLE}"`);
expect("resolves before the claim", ask(claimer, "resolve", ["--handle", HANDLE]), "null");
const claimTx = send(claimer, "claim", ["--owner", claimer.address, "--handle", HANDLE]);
expect("resolve", ask(claimer, "resolve", ["--handle", HANDLE]), claimer.address);
expect("owner_of", ask(claimer, "owner_of", ["--handle", HANDLE]), claimer.address);
expect("handle_of the owner", ask(claimer, "handle_of", ["--owner", claimer.address]), HANDLE);
expect("a second claim for it is refused (error 2, HandleTaken)", refusedWith(2, rival, "claim", ["--owner", rival.address, "--handle", HANDLE]), true);
expect('claiming the reserved name "senda" is refused (error 3, HandleReserved)', refusedWith(3, rival, "claim", ["--owner", rival.address, "--handle", "senda"]), true);

// ───────────────────────── 2. update: rename ─────────────────────────
step(`Renaming "${OLD}" to "${NEW}" with update`);
const firstClaimTx = send(renamer, "claim", ["--owner", renamer.address, "--handle", OLD]);
expect("renaming to a name that is taken is refused (error 2, HandleTaken)", refusedWith(2, renamer, "update", ["--handle", OLD, "--new_handle", HANDLE]), true);
expect("renaming to a reserved name is refused (error 3, HandleReserved)", refusedWith(3, renamer, "update", ["--handle", OLD, "--new_handle", "senda"]), true);
const renameTx = send(renamer, "update", ["--handle", OLD, "--new_handle", NEW]);
expect("the new name pays its owner", ask(renamer, "resolve", ["--handle", NEW]), renamer.address);
expect("handle_of the owner", ask(renamer, "handle_of", ["--owner", renamer.address]), NEW);
expect("the old name resolves to", ask(renamer, "resolve", ["--handle", OLD]), "null");
expect("the old name is available", ask(renamer, "is_available", ["--handle", OLD]), "false");
expect("claiming the old name is refused (error 7, CoolingDown)", refusedWith(7, rival, "claim", ["--owner", rival.address, "--handle", OLD]), true);
expect("renaming again straight away is refused (error 13, RenameTooSoon)", refusedWith(13, renamer, "update", ["--handle", NEW, "--new_handle", `next_${RUN}`]), true);

// ───────────────────────── 3. transfer ─────────────────────────
step(`Handing "${NEW}" to another account, both signing`);
// The receiver here is the registry's admin wallet. Its key is not on this machine, so only the owner can sign.
const ADMIN = m.data.contracts.handle_registry.constructor.admin;
const alone = stellar(["contract", "invoke", "--id", registry, "--source", renamer.name, "--network", "testnet", "--", "transfer", "--handle", NEW, "--new_owner", ADMIN], { allowFail: true });
expect("a hand-over the receiver has not signed does not go through", alone.status !== 0, true);
expect("so the handle is still its owner's", ask(renamer, "owner_of", ["--handle", NEW]), renamer.address);
// Naming the receiver by its local identity lets the CLI sign their approval as well as the owner's.
const transferTx = send(renamer, "transfer", ["--handle", NEW, "--new_owner", receiver.name]);
expect("owner_of", ask(receiver, "owner_of", ["--handle", NEW]), receiver.address);
expect("it now pays", ask(receiver, "resolve", ["--handle", NEW]), receiver.address);
expect("the old owner's handle", ask(renamer, "handle_of", ["--owner", renamer.address]), "null");
expect("the 7-day wait moved with the handle (error 13, RenameTooSoon)", refusedWith(13, receiver, "update", ["--handle", NEW, "--new_handle", `next_${RUN}`]), true);

// ───────────────────────── 4. release ─────────────────────────
step(`Giving up "${NEW}"`);
const releaseTx = send(receiver, "release", ["--handle", NEW]);
expect("resolves to", ask(receiver, "resolve", ["--handle", NEW]), "null");
expect("its last owner's handle", ask(receiver, "handle_of", ["--owner", receiver.address]), "null");
expect("claiming it again is refused (error 7, CoolingDown)", refusedWith(7, receiver, "claim", ["--owner", receiver.address, "--handle", NEW]), true);

if (process.exitCode) {
  console.error("\nA check failed. The manifest was not changed.");
  process.exit(1);
}
const data = JSON.parse(readFileSync(m.path, "utf8"));
data.liveChecks = {
  ...data.liveChecks,
  handlesRanAt: new Date().toISOString(),
  handleClaim: {
    handle: HANDLE, claimTx, explorer: tx(claimTx), owner: claimer.address, resolvesTo: claimer.address,
    secondClaimRefused: "Error #2 HandleTaken", reservedNameRefused: "Error #3 HandleReserved",
  },
  handleRename: {
    from: OLD, to: NEW, claimTx: firstClaimTx, updateTx: renameTx, explorer: tx(renameTx), owner: renamer.address,
    newNameResolvesTo: renamer.address, oldNameResolvesTo: null, oldNameClaimRefused: "Error #7 CoolingDown (30 days)",
    secondRenameRefused: "Error #13 RenameTooSoon (7 days)",
    takenNameRefused: "Error #2 HandleTaken", reservedNameRefused: "Error #3 HandleReserved",
  },
  handleTransfer: {
    handle: NEW, transferTx, explorer: tx(transferTx), from: renamer.address, to: receiver.address,
    signedBy: "both accounts", withoutTheReceiversSignature: "did not go through", renameByNewOwnerRefused: "Error #13 RenameTooSoon (the wait moves with the handle)",
  },
  handleRelease: { handle: NEW, releaseTx, explorer: tx(releaseTx), by: receiver.address, resolvesTo: null, claimAgainRefused: "Error #7 CoolingDown (30 days)" },
};
writeFileSync(m.path, JSON.stringify(data, null, 2) + "\n");
step("All checks passed");
console.log(`Recorded in ${m.path}`);
