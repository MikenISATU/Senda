#!/usr/bin/env node
// Senda TESTNET deployment of creator_pay and handle_registry.
// creator_pay is pointed at the fee splitter that is already live, so paid posts
// with co-creators use the same fee rate and the same fee recipients as everything else.
// The deployer secret stays inside the Stellar CLI identity store.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  CONTRACTS_DIR, MANIFEST_DIR, TESTNET_PASSPHRASE, gitCommit, loadEnv, sha256File, stellar, step, txHashFrom,
} from "./lib.mjs";

const env = loadEnv();
const NETWORK = env.STELLAR_NETWORK || "testnet";
if (NETWORK !== "testnet") {
  console.error("This script deploys to TESTNET only. Mainnet uses deploy-mainnet-plan.mjs (dry run + manual approval).");
  process.exit(1);
}
const IDENT = env.SENDA_TESTNET_IDENTITY || "senda-testnet-deployer";
const G = /^G[A-Z2-7]{55}$/;
const C = /^C[A-Z2-7]{55}$/;

// Names nobody may claim: the app's own reserved usernames, plus Senda's wallets and roles.
const RESERVED = (env.HANDLE_RESERVED ||
  "admin,senda,support,help,api,settings,wallet,jobs,explore,home,login,earn,messages,mediator,system,root,sendastellar,treasury,community,official,security")
  .split(",").map((s) => s.trim()).filter(Boolean);
const badName = RESERVED.find((h) => !/^[a-z0-9_]{3,20}$/.test(h));
if (badName) {
  console.error(`Reserved name "${badName}" is not a valid handle (3 to 20 of a-z, 0-9, underscore).`);
  process.exit(1);
}

/** The fee splitter recorded in the newest manifest that has one. */
function splitterFromManifests() {
  const files = readdirSync(MANIFEST_DIR).filter((f) => f.startsWith("testnet-") && f.endsWith(".json")).sort().reverse();
  for (const f of files) {
    const id = JSON.parse(readFileSync(join(MANIFEST_DIR, f), "utf8")).contracts?.fee_splitter?.contractId;
    if (id) return { id, from: f };
  }
  return null;
}

step("Checking Stellar CLI");
const cliVersion = stellar(["--version"]).stdout.split("\n")[0];
console.log(cliVersion);

step(`Resolving deployer identity "${IDENT}" (public key only)`);
const addr = stellar(["keys", "address", IDENT], { allowFail: true });
if (addr.status !== 0 || !G.test(addr.stdout)) {
  console.error(`\nIdentity "${IDENT}" not found. Create it once (secret stays in your OS keychain):\n\n  stellar keys generate ${IDENT} --network testnet --fund --secure-store\n\nIf your CLI version lacks --secure-store, omit it (the key is then stored in the CLI config folder, never in this repo).`);
  process.exit(1);
}
const DEPLOYER = addr.stdout;
console.log(`Deployer: ${DEPLOYER}`);
// Who can hand over the admin role and upgrade (after 7 days). Defaults to the deployer.
const ADMIN = env.CONTRACT_ADMIN_ADDRESS || DEPLOYER;
if (!G.test(ADMIN)) {
  console.error("CONTRACT_ADMIN_ADDRESS must be a public G... address.");
  process.exit(1);
}
console.log(`Admin:    ${ADMIN}`);

step("Finding the live fee splitter");
const found = env.SOROBAN_FEE_SPLITTER_CONTRACT_ID ? { id: env.SOROBAN_FEE_SPLITTER_CONTRACT_ID, from: "SOROBAN_FEE_SPLITTER_CONTRACT_ID" } : splitterFromManifests();
if (!found || !C.test(found.id)) {
  console.error("No fee splitter found. Deploy it first (pnpm contracts:deploy:testnet) or set SOROBAN_FEE_SPLITTER_CONTRACT_ID.");
  process.exit(1);
}
const SPLITTER = found.id;
console.log(`fee_splitter: ${SPLITTER} (from ${found.from})`);
const read = (id, fn, args = []) =>
  stellar(["contract", "invoke", "--id", id, "--source", IDENT, "--network", "testnet", "--send=no", "--", fn, ...args]).stdout;
const splitterConfig = JSON.parse(read(SPLITTER, "get_config"));
const splitterShares = JSON.parse(read(SPLITTER, "get_shares"));
console.log(`It answers: fees ${splitterConfig.send_fee_bps}/${splitterConfig.platform_fee_bps} bps, paused ${splitterConfig.paused}, ${splitterShares.length} fee recipients`);

step("Running contract tests (cargo test)");
const t = spawnSync("cargo", ["test", "--locked", "--quiet"], { cwd: CONTRACTS_DIR, stdio: "inherit", shell: process.platform === "win32" });
if (t.status !== 0) {
  console.error("Contract tests failed. Not deploying.");
  process.exit(1);
}

step("Building wasm (stellar contract build)");
stellar(["contract", "build", "--locked"], { cwd: CONTRACTS_DIR });
const wasmDir = join(CONTRACTS_DIR, "target", "wasm32v1-none", "release");

function deploy(name, alias, ctorArgs) {
  const wasm = join(wasmDir, `${name}.wasm`);
  const sha = sha256File(wasm);
  step(`Uploading and deploying ${name} (sha256 ${sha})`);
  const up = stellar(["contract", "upload", "--wasm", wasm, "--source", IDENT, "--network", "testnet"]);
  const wasmHash = up.stdout.split(/\s+/).pop();
  const dep = stellar(["contract", "deploy", "--wasm-hash", wasmHash, "--source", IDENT, "--network", "testnet", "--alias", alias, "--", ...ctorArgs]);
  const contractId = dep.stdout.split(/\s+/).pop();
  if (!C.test(contractId)) throw new Error(`Could not read the ${name} contract id from:\n${dep.stdout}`);
  console.log(`${name}: ${contractId}`);
  return {
    contractId, wasmSha256: sha, wasmHash, uploadTx: txHashFrom(up.stderr), deployTx: txHashFrom(dep.stderr),
    explorer: `https://stellar.expert/explorer/testnet/contract/${contractId}`,
  };
}

const creatorPay = deploy("creator_pay", "senda_creator_pay", ["--admin", ADMIN, "--fee_splitter", SPLITTER]);
const registry = deploy("handle_registry", "senda_handle_registry", ["--admin", ADMIN, "--reserved", JSON.stringify(RESERVED)]);

step("Reading both contracts back from the network");
const payConfig = JSON.parse(read(creatorPay.contractId, "get_config"));
const regConfig = JSON.parse(read(registry.contractId, "get_config"));
const sendaReserved = read(registry.contractId, "is_reserved", ["--handle", "senda"]);
console.log(`creator_pay.get_config      ${JSON.stringify(payConfig)}`);
console.log(`handle_registry.get_config  ${JSON.stringify(regConfig)}`);
console.log(`handle_registry.is_reserved("senda")  ${sendaReserved}`);
if (payConfig.admin !== ADMIN || payConfig.fee_splitter !== SPLITTER || regConfig.admin !== ADMIN || sendaReserved !== "true") {
  console.error("The deployed contracts do not answer with the settings they were given. Stopping before a manifest is written.");
  process.exit(1);
}

const now = new Date();
const manifest = {
  release: "senda-contracts-0.3.0",
  network: "testnet",
  networkPassphrase: TESTNET_PASSPHRASE,
  deployerPublicKey: DEPLOYER,
  sourceCommit: gitCommit(),
  deployedAt: now.toISOString(),
  tooling: `${cliVersion} (build, upload, deploy)`,
  contracts: {
    creator_pay: {
      ...creatorPay,
      constructor: { admin: ADMIN, fee_splitter: SPLITTER },
      onChainConfig: payConfig,
      feeSplitterAtDeploy: { config: splitterConfig, shares: splitterShares },
      permissions: "admin: two-step handover of the admin role, upgrade after a 7-day timelock. Nothing else: no function lets the admin change a post, a price, a split, a payment or anyone's access. The fee splitter address is fixed. creator: list a post, stop or restart its sale. buyer: buy once.",
    },
    handle_registry: {
      ...registry,
      constructor: { admin: ADMIN, reserved: RESERVED },
      onChainConfig: regConfig,
      permissions: "admin: reserve or free names nobody owns, two-step handover of the admin role, upgrade after a 7-day timelock. No function lets the admin take, move or re-point a handle someone owns. owner: update the target, transfer (new owner signs too), release.",
    },
  },
};
mkdirSync(MANIFEST_DIR, { recursive: true });
const file = join(MANIFEST_DIR, `testnet-${now.toISOString().replace(/[:.]/g, "-")}.json`);
writeFileSync(file, JSON.stringify(manifest, null, 2) + "\n");

step("Done");
console.log(`Manifest: ${file}`);
console.log(`\nSOROBAN_CREATOR_PAY_CONTRACT_ID=${creatorPay.contractId}`);
console.log(`SOROBAN_HANDLE_REGISTRY_CONTRACT_ID=${registry.contractId}`);
console.log(`\nNext: node ops/deployer/scripts/prove-creators-testnet.mjs  (a split purchase and a handle claim, recorded in the manifest)`);
