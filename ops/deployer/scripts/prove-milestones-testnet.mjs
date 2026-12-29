#!/usr/bin/env node
// Live proof on TESTNET for milestone jobs in job_escrow, recorded in the newest manifest:
// one job with three milestones, paid in test XLM. Two are funded, proven and released.
// The third is funded, proven and then disputed by the client, and stays with the mediator.
// The client and the freelancer are throw-away test accounts made on the spot and funded by Friendbot.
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
const escrow = m?.data.contracts?.job_escrow?.contractId;
const XLM = m?.data.assets?.XLM_SAC;
if (!escrow || !m.data.contracts.job_escrow.extends || !XLM) {
  console.error("The newest testnet manifest has no job_escrow with milestones. Run deploy-milestones-testnet.mjs first.");
  process.exit(1);
}
const RUN = Date.now().toString(36);
const tx = (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
const STROOPS = 10_000_000n;
const xlm = (stroops) => {
  const v = BigInt(stroops);
  return `${v / STROOPS}.${String(v % STROOPS).padStart(7, "0")}`;
};
// 10, 20 and 30 test XLM, due in 7, 14 and 21 days.
const AMOUNTS = [10n * STROOPS, 20n * STROOPS, 30n * STROOPS];
const DAY = 24 * 60 * 60;
const nowSecs = Math.floor(Date.now() / 1000);
const DEADLINES = [7, 14, 21].map((d) => nowSecs + d * DAY);
const hex32 = () => randomBytes(32).toString("hex");
// The contract stores a milestone's status as a number; these are the names in milestones.rs, in order.
const STATUS = ["Unfunded", "Funded", "ProofSubmitted", "RevisionRequested", "Disputed", "Paid", "Refunded", "Resolved"];
const status = (milestone) => STATUS[milestone.status] ?? String(milestone.status);

function account(role) {
  const name = `senda-demo-${role}-${RUN}`;
  stellar(["keys", "generate", name, "--network", "testnet", "--fund"]);
  const address = stellar(["keys", "address", name]).stdout;
  console.log(`${role.padEnd(11)} ${address}`);
  return { name, address };
}
/** Sends a contract call signed by `who`. Returns its transaction hash and what the call returned. */
function send(who, fn, args) {
  const r = stellar(["contract", "invoke", "--id", escrow, "--source", who.name, "--network", "testnet", "--", fn, ...args]);
  const hash = txHashFrom(r.stderr);
  if (!hash) throw new Error(`No transaction hash for ${fn}:\n${r.stderr}`);
  console.log(`${fn.padEnd(24)} ${tx(hash)}`);
  return { hash, out: r.stdout.replace(/^"|"$/g, "") };
}
/** Asks the network what a call would do, without sending it. */
function ask(who, fn, args, opts = {}) {
  const r = stellar(["contract", "invoke", "--id", escrow, "--source", who.name, "--network", "testnet", "--send=no", "--", fn, ...args], opts);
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
// (each_step_needs_its_own_signer, only_the_two_parties_can_dispute_and_only_the_mediator_can_resolve).
// What a dry run does show is every refusal the contract makes by its own rules.
/** True when the network would refuse the call with this contract error. */
const refusedWith = (code, who, fn, args) => {
  const r = ask(who, fn, args, { allowFail: true });
  return r.status !== 0 && new RegExp(`#${code}\\b`).test(r.stderr);
};
const tokenBalance = (who, of) =>
  stellar(["contract", "invoke", "--id", XLM, "--source", who.name, "--network", "testnet", "--send=no", "--", "balance", "--id", of]).stdout.replace(/"/g, "");

step("Making throw-away test accounts (Friendbot)");
const client = account("client");
const freelancer = account("freelancer");
console.log(`escrow      ${escrow}\ntoken       ${XLM} (test XLM)`);
const cfg = JSON.parse(ask(client, "get_config", []));
const feeBps = BigInt(cfg.fee_bps);
const fee = (amount) => (amount * feeBps) / 10_000n;
const lockedBefore = BigInt(ask(client, "total_locked", ["--token", XLM]));
const heldBefore = BigInt(tokenBalance(client, escrow));
const collectorBefore = BigInt(tokenBalance(client, cfg.fee_collector));

// ───────────────────────── open ─────────────────────────
step("Opening a job with three milestones (10, 20 and 30 test XLM)");
const salt = hex32();
const expectedId = ask(client, "milestone_job_id_for", ["--client", client.address, "--salt", salt]);
const open = send(client, "open_milestone_job", [
  "--salt", salt, "--client", client.address, "--freelancer", freelancer.address, "--token", XLM,
  "--amounts", JSON.stringify(AMOUNTS.map(String)), "--deadlines", JSON.stringify(DEADLINES),
]);
const job = open.out;
const J = ["--job_id", job];
const read = () => JSON.parse(ask(client, "get_milestone_job", J));
expect("job id", job, expectedId);
let j = read();
expect("milestones", j.milestones.length, 3);
expect("agreed total", xlm(j.total), "60.0000000");
expect("paid in after opening", xlm(j.funded), "0.0000000");
expect("every milestone starts", j.milestones.map(status).join(", "), "Unfunded, Unfunded, Unfunded");

// ───────────────────────── milestone 1: released ─────────────────────────
step("Milestone 1: funded, proven, approved");
const fund1 = send(client, "fund_milestone", [...J, "--index", "0"]);
expect("funding it a second time is refused (error 6, InvalidState)", refusedWith(6, client, "fund_milestone", [...J, "--index", "0"]), true);
expect("a refund before its deadline is refused (error 9, DeadlineNotReached)", refusedWith(9, client, "refund_expired_milestone", [...J, "--index", "0"]), true);
const proof1 = send(freelancer, "submit_milestone_proof", [...J, "--index", "0", "--proof_hash", hex32()]);
expect("claiming before the review window ends is refused (error 10, ReviewWindowOpen)", refusedWith(10, freelancer, "claim_milestone_after_review", [...J, "--index", "0"]), true);
const freelancerBefore1 = BigInt(tokenBalance(client, freelancer.address));
const approve1 = send(client, "approve_milestone", [...J, "--index", "0"]);
j = read();
expect("milestone 1", status(j.milestones[0]), "Paid");
expect("milestone 1 paid the freelancer", xlm(j.milestones[0].paid_freelancer), xlm(AMOUNTS[0] - fee(AMOUNTS[0])));
expect("milestone 1 fee", xlm(j.milestones[0].paid_fee), xlm(fee(AMOUNTS[0])));
// The freelancer signed nothing in the approval, so the whole difference is the payment.
expect("the freelancer's balance went up by", xlm(BigInt(tokenBalance(client, freelancer.address)) - freelancerBefore1), xlm(AMOUNTS[0] - fee(AMOUNTS[0])));
expect("releasing it again is refused (error 6, InvalidState)", refusedWith(6, client, "approve_milestone", [...J, "--index", "0"]), true);

// ───────────────────────── milestone 2: released ─────────────────────────
step("Milestones 2 and 3 funded; milestone 2 proven and approved");
const fund2 = send(client, "fund_milestone", [...J, "--index", "1"]);
const fund3 = send(client, "fund_milestone", [...J, "--index", "2"]);
const proof2 = send(freelancer, "submit_milestone_proof", [...J, "--index", "1", "--proof_hash", hex32()]);
const approve2 = send(client, "approve_milestone", [...J, "--index", "1"]);
j = read();
expect("milestone 2", status(j.milestones[1]), "Paid");
expect("milestone 3 is still held", status(j.milestones[2]), "Funded");

// ───────────────────────── milestone 3: disputed ─────────────────────────
step("Milestone 3: proven, then disputed by the client");
const proof3 = send(freelancer, "submit_milestone_proof", [...J, "--index", "2", "--proof_hash", hex32()]);
const dispute3 = send(client, "open_milestone_dispute", [...J, "--index", "2", "--by", client.address]);
j = read();
expect("milestone 3", status(j.milestones[2]), "Disputed");
expect("disputed with proof waiting", j.milestones[2].disputed_with_proof, true);
expect("approving a disputed milestone is refused (error 6, InvalidState)", refusedWith(6, client, "approve_milestone", [...J, "--index", "2"]), true);
expect("the freelancer giving it up is refused (error 6, InvalidState)", refusedWith(6, freelancer, "cancel_milestone_by_freelancer", [...J, "--index", "2"]), true);
expect("a split larger than the milestone is refused (error 3, InvalidAmount)", refusedWith(3, client, "resolve_milestone_dispute", [...J, "--index", "2", "--freelancer_amount", String(AMOUNTS[2] + 1n)]), true);
expect("the fallback before 30 days is refused (error 17, DisputeNotStale)", refusedWith(17, client, "resolve_stale_milestone_dispute", [...J, "--index", "2"]), true);
expect("milestones 1 and 2 stay released", `${status(j.milestones[0])}, ${status(j.milestones[1])}`, "Paid, Paid");

// ───────────────────────── the books ─────────────────────────
step("Partial-release accounting for the job");
const released = AMOUNTS[0] + AMOUNTS[1];
expect("agreed total", xlm(j.total), "60.0000000");
expect("paid in", xlm(j.funded), "60.0000000");
expect("paid to the freelancer", xlm(j.paid_freelancer), xlm(released - fee(released)));
expect("platform fee", xlm(j.paid_fee), xlm(fee(released)));
expect("returned to the client", xlm(j.refunded_client), "0.0000000");
expect("still held (the disputed milestone)", xlm(j.locked), xlm(AMOUNTS[2]));
expect("paid in = paid + fee + returned + held", BigInt(j.funded) === BigInt(j.paid_freelancer) + BigInt(j.paid_fee) + BigInt(j.refunded_client) + BigInt(j.locked), true);
const lockedAfter = BigInt(ask(client, "total_locked", ["--token", XLM]));
const heldAfter = BigInt(tokenBalance(client, escrow));
expect("the contract's locked total went up by", xlm(lockedAfter - lockedBefore), xlm(AMOUNTS[2]));
expect("the contract's token balance went up by", xlm(heldAfter - heldBefore), xlm(AMOUNTS[2]));
expect("the contract holds exactly what is locked", heldAfter === lockedAfter, true);
expect("the fee collector received", xlm(BigInt(tokenBalance(client, cfg.fee_collector)) - collectorBefore), xlm(fee(released)));

if (process.exitCode) {
  console.error("\nA check failed. The manifest was not changed.");
  process.exit(1);
}
const data = JSON.parse(readFileSync(m.path, "utf8"));
const link = (hash) => ({ tx: hash, explorer: tx(hash) });
data.liveChecks = {
  ...data.liveChecks,
  milestonesRanAt: new Date().toISOString(),
  milestoneJob: {
    note: "One job, three milestones, paid in test XLM. Milestones 1 and 2 were released by the client. Milestone 3 was disputed by the client with proof waiting and stays with the mediator: the mediator is the project deployer wallet, whose key is not on the machine that ran this. If the mediator does not act within 30 days, anyone can settle it; because proof was waiting, that pays the freelancer.",
    contractId: escrow,
    jobId: job,
    client: client.address,
    freelancer: freelancer.address,
    mediator: j.mediator,
    token: `${XLM} (test XLM)`,
    feeBps: Number(feeBps),
    open: link(open.hash),
    milestones: [
      { index: 0, amount: xlm(AMOUNTS[0]), outcome: "Paid", fund: link(fund1.hash), proof: link(proof1.hash), approve: link(approve1.hash), paidFreelancer: xlm(j.milestones[0].paid_freelancer), paidFee: xlm(j.milestones[0].paid_fee) },
      { index: 1, amount: xlm(AMOUNTS[1]), outcome: "Paid", fund: link(fund2.hash), proof: link(proof2.hash), approve: link(approve2.hash), paidFreelancer: xlm(j.milestones[1].paid_freelancer), paidFee: xlm(j.milestones[1].paid_fee) },
      { index: 2, amount: xlm(AMOUNTS[2]), outcome: "Disputed", fund: link(fund3.hash), proof: link(proof3.hash), dispute: link(dispute3.hash), disputedBy: "client", disputedWithProof: true, held: xlm(AMOUNTS[2]) },
    ],
    accounting: {
      total: xlm(j.total), funded: xlm(j.funded), paidFreelancer: xlm(j.paid_freelancer), paidFee: xlm(j.paid_fee), refundedClient: xlm(j.refunded_client), locked: xlm(j.locked),
      rule: "funded = paidFreelancer + paidFee + refundedClient + locked",
    },
    contract: {
      lockedBeforeThisRun: xlm(lockedBefore), lockedAfterThisRun: xlm(lockedAfter), tokenBalanceAfterThisRun: xlm(heldAfter),
      note: "Whole-contract totals for test XLM. Anything locked before this run belongs to earlier jobs on the same contract, such as an earlier run of this script.",
    },
    refusals: {
      fundTwice: "Error #6 InvalidState",
      refundBeforeDeadline: "Error #9 DeadlineNotReached",
      claimBeforeReviewWindowEnds: "Error #10 ReviewWindowOpen",
      releaseTwice: "Error #6 InvalidState",
      approveWhileDisputed: "Error #6 InvalidState",
      freelancerCancelWhileDisputed: "Error #6 InvalidState",
      splitLargerThanTheMilestone: "Error #3 InvalidAmount",
      fallbackBefore30Days: "Error #17 DisputeNotStale",
    },
  },
};
writeFileSync(m.path, JSON.stringify(data, null, 2) + "\n");
step("All checks passed");
console.log(`Job ${job}\nRecorded in ${m.path}`);
