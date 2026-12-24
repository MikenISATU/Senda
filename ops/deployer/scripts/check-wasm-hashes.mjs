#!/usr/bin/env node
// Compares the wasm just built from this repository with the code hashes recorded
// when each contract was deployed (ops/deployer/manifests/testnet-*.json).
// A match means the code deployed on testnet is the code in this repository.
// Build first: cd contracts && stellar contract build --locked
// Reads files only. No network, no keys.
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CONTRACTS_DIR, MANIFEST_DIR, sha256File } from "./lib.mjs";

const wasmDir = join(CONTRACTS_DIR, "target", "wasm32v1-none", "release");
// The newest record of each contract wins.
const deployed = {};
for (const f of readdirSync(MANIFEST_DIR).filter((n) => n.startsWith("testnet-") && n.endsWith(".json")).sort()) {
  for (const [name, c] of Object.entries(JSON.parse(readFileSync(join(MANIFEST_DIR, f), "utf8")).contracts ?? {})) {
    if (c.wasmSha256 && c.contractId) deployed[name] = { sha: c.wasmSha256, id: c.contractId, manifest: f };
  }
}
const names = Object.keys(deployed).sort();
if (!names.length) {
  console.error("No deployed contracts found in the manifests.");
  process.exit(1);
}

let ok = true;
const rows = [];
for (const name of names) {
  const d = deployed[name];
  const file = join(wasmDir, `${name}.wasm`);
  const built = existsSync(file) ? sha256File(file) : null;
  const match = built === d.sha;
  ok &&= match;
  rows.push({ name, id: d.id, built: built ?? "not built", sha: d.sha, match });
  console.log(`${match ? "MATCH   " : "MISMATCH"} ${name}\n  testnet ${d.id}\n  deployed ${d.sha} (${d.manifest})\n  built    ${built ?? "not built"}`);
}

if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = [
    "## Built wasm compared with testnet",
    "",
    "| Contract | Testnet contract | SHA-256 of the built wasm | Same as deployed |",
    "|---|---|---|---|",
    ...rows.map((r) => `| ${r.name} | \`${r.id}\` | \`${r.built}\` | ${r.match ? "yes" : "NO"} |`),
    "",
  ];
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
}
console.log(ok ? "\nEvery contract matches the code deployed on testnet." : "\nAt least one contract differs from the code deployed on testnet.");
process.exit(ok ? 0 : 1);
