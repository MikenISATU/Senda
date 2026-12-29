#!/usr/bin/env node
// Senda TESTNET: deploys job_escrow with milestone jobs and records it next to the contracts already live.
// A deployed contract cannot be changed in place (upgrades wait 7 days and belong to the admin), so the
// escrow with milestones is a new contract with a new address. The escrow the app uses today stays on
// testnet, untouched, and is named in the manifest.
// The new contract is given the same roles, fee, review window and tokens as the one it extends: they are
// read from the network, not typed in. The deployer secret stays inside the Stellar CLI identity store.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { spawnSync } from "node:child_process";
import { CONTRACTS_DIR, MANIFEST_DIR, gitCommit, latestManifest, loadEnv, sha256File, stellar, step, txHashFrom } from "./lib.mjs";

const env = loadEnv();
if ((env.STELLAR_NETWORK || "testnet") !== "testnet") {
  console.error("This script deploys to TESTNET only. Mainnet uses deploy-mainnet-plan.mjs (dry run + manual approval).");
  process.exit(1);
}
const IDENT = env.SENDA_TESTNET_IDENTITY || "senda-testnet-deployer";
const G = /^G[A-Z2-7]{55}$/;
const C = /^C[A-Z2-7]{55}$/;

// The newest record of each contract, across every testnet manifest.
const newest = {};
for (const f of readdirSync(MANIFEST_DIR).filter((n) => n.startsWith("testnet-") && n.endsWith(".json")).sort()) {
  const data = JSON.parse(readFileSync(join(MANIFEST_DIR, f), "utf8"));
  for (const [name, c] of Object.entries(data.contracts ?? {})) {
    if (c.contractId && c.wasmSha256) newest[name] = { ...c, deployedAt: c.deployedAt ?? data.deployedAt, manifest: c.carriedFrom ?? f };
  }
}
const prev = latestManifest("testnet");
const old = newest.job_escrow;
if (!prev || !old) {
  console.error("No job_escrow found in the testnet manifests. Run deploy-testnet.mjs first.");
  process.exit(1);
}
const TOKENS = [prev.data.assets?.XLM_SAC, prev.data.assets?.USDC_SAC];
if (!TOKENS.every((t) => C.test(t ?? ""))) {
  console.error("The newest manifest does not name the XLM and USDC token contracts.");
  process.exit(1);
}

step("Checking Stellar CLI");
const cliVersion = stellar(["--version"]).stdout.split("\n")[0];
console.log(cliVersion);

step(`Resolving deployer identity "${IDENT}" (public key only)`);
const addr = stellar(["keys", "address", IDENT], { allowFail: true });
if (addr.status !== 0 || !G.test(addr.stdout)) {
  console.error(`\nIdentity "${IDENT}" not found. Create it once:\n\n  stellar keys generate ${IDENT} --network testnet --fund\n`);
  process.exit(1);
}
const DEPLOYER = addr.stdout;

step(`Reading the settings of the escrow in use (${old.contractId})`);
const readFrom = (id, fn, args = []) => stellar(["contract", "invoke", "--id", id, "--source", IDENT, "--network", "testnet", "--send=no", "--", fn, ...args]).stdout;
const cfg = JSON.parse(readFrom(old.contractId, "get_config"));
for (const t of TOKENS) {
  if (readFrom(old.contractId, "is_token_allowed", ["--token", t]) !== "true") {
    console.error(`Token ${t} is not accepted by the escrow in use. Stopping.`);
    process.exit(1);
  }
}
console.log(`Deployer:       ${DEPLOYER}\nadmin:          ${cfg.admin}\nguardian:       ${cfg.guardian}\nmediator:       ${cfg.mediator}\nfee collector:  ${cfg.fee_collector}\nfee:            ${cfg.fee_bps} bps\nreview window:  ${cfg.review_period} s\ntokens:         ${TOKENS.join(", ")}`);

step("Running contract tests (cargo test)");
const t = spawnSync("cargo", ["test", "--locked", "--quiet"], { cwd: CONTRACTS_DIR, stdio: "inherit", shell: process.platform === "win32" });
if (t.status !== 0) {
  console.error("Contract tests failed. Not deploying.");
  process.exit(1);
}

step("Building wasm (stellar contract build)");
stellar(["contract", "build", "--locked"], { cwd: CONTRACTS_DIR });
const wasm = join(CONTRACTS_DIR, "target", "wasm32v1-none", "release", "job_escrow.wasm");
const sha = sha256File(wasm);
if (sha === old.wasmSha256) {
  console.error("The built job_escrow is byte for byte the one already deployed. Nothing new to deploy.");
  process.exit(1);
}

step(`Uploading and deploying job_escrow (sha256 ${sha})`);
const up = stellar(["contract", "upload", "--wasm", wasm, "--source", IDENT, "--network", "testnet"]);
const wasmHash = up.stdout.split(/\s+/).pop();
const dep = stellar([
  "contract", "deploy", "--wasm-hash", wasmHash, "--source", IDENT, "--network", "testnet", "--",
  "--admin", cfg.admin, "--guardian", cfg.guardian, "--mediator", cfg.mediator, "--fee_collector", cfg.fee_collector,
  "--fee_bps", String(cfg.fee_bps), "--review_period", String(cfg.review_period), "--allowed_tokens", JSON.stringify(TOKENS),
]);
const contractId = dep.stdout.split(/\s+/).pop();
if (!C.test(contractId)) throw new Error(`Could not read the contract id from:\n${dep.stdout}`);
console.log(`job_escrow (with milestones): ${contractId}`);

step("Reading it back from the network");
const onChain = JSON.parse(readFrom(contractId, "get_config"));
const tokensOk = TOKENS.every((tk) => readFrom(contractId, "is_token_allowed", ["--token", tk]) === "true");
console.log(`get_config  ${JSON.stringify(onChain)}\ntokens accepted  ${tokensOk}`);
const same = ["admin", "guardian", "mediator", "fee_collector", "fee_bps", "review_period"].every((k) => onChain[k] === cfg[k]);
if (!same || onChain.paused !== false || !tokensOk) {
  console.error("The deployed contract does not answer with the settings it was given. Stopping before a manifest is written.");
  process.exit(1);
}

const now = new Date();
const carried = Object.fromEntries(
  Object.entries(prev.data.contracts ?? {}).map(([name, c]) => [name, { ...c, deployedAt: c.deployedAt ?? prev.data.deployedAt, carriedFrom: c.carriedFrom ?? basename(prev.path) }]),
);
const manifest = {
  ...prev.data,
  release: env.RELEASE_NAME || "senda-contracts-0.4.0",
  deployerPublicKey: DEPLOYER,
  deployerNote: "A throw-away testnet account used only to upload and deploy. It has no role in any contract: admin, guardian and mediator are the project deployer wallet below.",
  sourceCommit: gitCommit(),
  sourceNote: "job_escrow was built from contracts/job_escrow as changed on top of this commit (milestone jobs added in milestones.rs). The other contracts are unchanged and are carried over from the manifests named in them. The code is identified by wasmSha256 below; the Contracts workflow rebuilds the wasm on every push and fails if a hash differs.",
  deployedAt: now.toISOString(),
  tooling: `${cliVersion} for build, upload and deploy; ${spawnSync("rustc", ["--version"], { encoding: "utf8" }).stdout.trim().split(" (")[0]}`,
  contracts: {
    ...carried,
    job_escrow: {
      contractId, wasmSha256: sha, wasmHash, uploadTx: txHashFrom(up.stderr), deployTx: txHashFrom(dep.stderr),
      explorer: `https://stellar.expert/explorer/testnet/contract/${contractId}`,
      deployedAt: now.toISOString(),
      constructor: { admin: cfg.admin, guardian: cfg.guardian, mediator: cfg.mediator, fee_collector: cfg.fee_collector, fee_bps: cfg.fee_bps, review_period: cfg.review_period, allowed_tokens: TOKENS },
      onChainConfig: onChain,
      permissions: "client: open a milestone job, fund each milestone, ask for a revision, approve. freelancer: submit proof, claim after the review window, give a milestone up. either of the two: open a dispute. mediator: split a disputed milestone between client and freelancer, nobody else. anyone: refund a milestone to its client after the deadline, settle a dispute the mediator left for 30 days. admin: fee, review window, roles and accepted tokens for jobs opened later, pause (stops new jobs and new funding only), upgrade after a 7-day timelock. No function lets admin, guardian or mediator send held money to themselves.",
      extends: {
        contractId: old.contractId, wasmSha256: old.wasmSha256, deployedAt: old.deployedAt, manifest: old.manifest,
        reason: "Milestone jobs: one agreement paid in stages, each milestone funded, proven, approved, refunded or disputed on its own, with running totals for the whole job. Single-payment jobs are the same code as before.",
        note: "The earlier escrow is still on testnet and is the one the app uses today; jobs funded on it stay there. The app moves to this contract when the milestone screens are integrated.",
      },
    },
  },
  liveChecks: { ...(prev.data.liveChecks ?? {}), note: `${prev.data.liveChecks?.note ?? ""} The checks above are those of ${basename(prev.path)}: those contracts have not changed. The milestone job check is added by prove-milestones-testnet.mjs.`.trim() },
};
mkdirSync(MANIFEST_DIR, { recursive: true });
const file = join(MANIFEST_DIR, `testnet-${now.toISOString().replace(/[:.]/g, "-")}.json`);
writeFileSync(file, JSON.stringify(manifest, null, 2) + "\n");

step("Done");
console.log(`Manifest: ${file}\n\nSOROBAN_MILESTONE_ESCROW_CONTRACT_ID=${contractId}\n\nNext: node ops/deployer/scripts/prove-milestones-testnet.mjs  (a three-milestone job: two released, one disputed, recorded in the manifest)`);
