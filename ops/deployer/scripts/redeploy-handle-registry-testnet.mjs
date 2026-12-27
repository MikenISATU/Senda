#!/usr/bin/env node
// Senda TESTNET: deploys a new handle_registry and records it next to the contracts already live.
// A deployed contract cannot be changed in place (upgrades wait 7 days and belong to the admin),
// so a change to the registry's rules is a new contract with a new address. The one it replaces
// stays on testnet and is named in the manifest.
// The deployer secret stays inside the Stellar CLI identity store.
import { mkdirSync, writeFileSync } from "node:fs";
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

const prev = latestManifest("testnet");
const old = prev?.data.contracts?.handle_registry;
if (!old?.contractId || !prev.data.contracts?.creator_pay?.contractId) {
  console.error("The newest testnet manifest has no creator_pay and handle_registry. Run deploy-creators-testnet.mjs first.");
  process.exit(1);
}
// The same admin and the same reserved names as the registry being replaced, unless told otherwise.
const ADMIN = env.CONTRACT_ADMIN_ADDRESS || old.constructor.admin;
const RESERVED = (env.HANDLE_RESERVED ? env.HANDLE_RESERVED.split(",") : old.constructor.reserved).map((s) => s.trim()).filter(Boolean);
const REASON = env.REDEPLOY_REASON || "";
if (!G.test(ADMIN)) {
  console.error("CONTRACT_ADMIN_ADDRESS must be a public G... address.");
  process.exit(1);
}
const badName = RESERVED.find((h) => !/^[a-z0-9_]{3,20}$/.test(h));
if (badName) {
  console.error(`Reserved name "${badName}" is not a valid handle (3 to 20 of a-z, 0-9, underscore).`);
  process.exit(1);
}
if (!REASON) {
  console.error("Say why the registry is being replaced: REDEPLOY_REASON=\"...\". It is written into the manifest.");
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
console.log(`Deployer: ${DEPLOYER}\nAdmin:    ${ADMIN}\nReplaces: ${old.contractId} (${basename(prev.path)})`);

step("Running contract tests (cargo test)");
const t = spawnSync("cargo", ["test", "--locked", "--quiet"], { cwd: CONTRACTS_DIR, stdio: "inherit", shell: process.platform === "win32" });
if (t.status !== 0) {
  console.error("Contract tests failed. Not deploying.");
  process.exit(1);
}

step("Building wasm (stellar contract build)");
stellar(["contract", "build", "--locked"], { cwd: CONTRACTS_DIR });
const wasm = join(CONTRACTS_DIR, "target", "wasm32v1-none", "release", "handle_registry.wasm");
const sha = sha256File(wasm);
if (sha === old.wasmSha256) {
  console.error("The built handle_registry is byte for byte the one already deployed. Nothing to replace.");
  process.exit(1);
}

step(`Uploading and deploying handle_registry (sha256 ${sha})`);
const up = stellar(["contract", "upload", "--wasm", wasm, "--source", IDENT, "--network", "testnet"]);
const wasmHash = up.stdout.split(/\s+/).pop();
const dep = stellar(["contract", "deploy", "--wasm-hash", wasmHash, "--source", IDENT, "--network", "testnet", "--", "--admin", ADMIN, "--reserved", JSON.stringify(RESERVED)]);
const contractId = dep.stdout.split(/\s+/).pop();
if (!C.test(contractId)) throw new Error(`Could not read the contract id from:\n${dep.stdout}`);
console.log(`handle_registry: ${contractId}`);

step("Reading it back from the network");
const read = (fn, args = []) => stellar(["contract", "invoke", "--id", contractId, "--source", IDENT, "--network", "testnet", "--send=no", "--", fn, ...args]).stdout;
const regConfig = JSON.parse(read("get_config"));
const sendaReserved = read("is_reserved", ["--handle", "senda"]);
console.log(`get_config            ${JSON.stringify(regConfig)}\nis_reserved("senda")  ${sendaReserved}`);
if (regConfig.admin !== ADMIN || sendaReserved !== "true") {
  console.error("The deployed contract does not answer with the settings it was given. Stopping before a manifest is written.");
  process.exit(1);
}

const now = new Date();
const { handleClaim: oldClaim, ...keptChecks } = prev.data.liveChecks ?? {};
const manifest = {
  ...prev.data,
  release: env.RELEASE_NAME || "senda-contracts-0.3.1",
  deployerPublicKey: DEPLOYER,
  sourceCommit: gitCommit(),
  sourceNote: "handle_registry was built from contracts/handle_registry as changed on top of this commit. creator_pay is unchanged and is carried over from the manifest named in it. The code is identified by wasmSha256 below; the Contracts workflow rebuilds the wasm on every push and fails if a hash differs.",
  deployedAt: now.toISOString(),
  tooling: `${cliVersion} for build, upload and deploy; ${spawnSync("rustc", ["--version"], { encoding: "utf8" }).stdout.trim().split(" (")[0]}`,
  contracts: {
    ...prev.data.contracts,
    creator_pay: { ...prev.data.contracts.creator_pay, deployedAt: prev.data.contracts.creator_pay.deployedAt ?? prev.data.deployedAt, carriedFrom: prev.data.contracts.creator_pay.carriedFrom ?? basename(prev.path) },
    handle_registry: {
      contractId, wasmSha256: sha, wasmHash, uploadTx: txHashFrom(up.stderr), deployTx: txHashFrom(dep.stderr),
      explorer: `https://stellar.expert/explorer/testnet/contract/${contractId}`,
      deployedAt: now.toISOString(),
      constructor: { admin: ADMIN, reserved: RESERVED },
      onChainConfig: regConfig,
      permissions: "admin: reserve or free names nobody owns, two-step handover of the admin role, upgrade after a 7-day timelock. No function lets the admin take, move or rename a handle someone owns. owner: update (rename), transfer (new owner signs too), release.",
      replaces: {
        contractId: old.contractId, wasmSha256: old.wasmSha256, deployTx: old.deployTx, deployedAt: old.deployedAt ?? prev.data.deployedAt, manifest: basename(prev.path),
        reason: REASON,
        note: "The replaced contract is still on testnet. The app does not call it; the Week 1 test page does when its first registry is chosen, so the two can be tried side by side. Handles claimed on it are not carried over.",
        ...(oldClaim ? { liveChecks: { handleClaim: oldClaim } } : {}),
      },
    },
  },
  liveChecks: { ...keptChecks, note: `${keptChecks.note ?? ""} The purchase checks are those of ${basename(prev.path)}: creator_pay has not changed. The handle checks for the new registry are added by prove-handles-testnet.mjs.`.trim() },
};
mkdirSync(MANIFEST_DIR, { recursive: true });
const file = join(MANIFEST_DIR, `testnet-${now.toISOString().replace(/[:.]/g, "-")}.json`);
writeFileSync(file, JSON.stringify(manifest, null, 2) + "\n");

step("Done");
console.log(`Manifest: ${file}\n\nSOROBAN_HANDLE_REGISTRY_CONTRACT_ID=${contractId}\n\nNext: node ops/deployer/scripts/prove-handles-testnet.mjs  (claim, rename, hand-over and release, recorded in the manifest)`);
