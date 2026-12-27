#!/usr/bin/env node
// Tops up a TESTNET wallet with Circle's test USDC without using Circle's faucet.
//
// How it works:
//   1. A throw-away test account is made on the spot and given test XLM by Friendbot.
//   2. That account swaps its XLM for test USDC on the test network's own exchange and has
//      the USDC delivered straight to the wallet named on the command line (one path payment).
//
// No key of yours is read or needed. The only key used belongs to the throw-away account:
// it exists in memory for this run, is never written anywhere, and is left holding a little test XLM.
// The addresses below are the test network's, so this script cannot touch mainnet.
//
// Usage:
//   node ops/deployer/scripts/topup-usdc-testnet.mjs <wallet address starting with G> [XLM to swap]
//
// XLM to swap: 1 to 9900, default 9000 (Friendbot gives a new account 10,000).
// The wallet must already hold a USDC trustline to Circle's testnet issuer.
import { Asset, BASE_FEE, Horizon, Keypair, Networks, Operation, StrKey, TransactionBuilder } from "@stellar/stellar-sdk";

const HORIZON = "https://horizon-testnet.stellar.org";
const FRIENDBOT = "https://friendbot.stellar.org";
const USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"; // Circle's testnet USDC
const USDC = new Asset("USDC", USDC_ISSUER);
/** The swap is cancelled if the price moves more than this between the quote and the swap. */
const SLIPPAGE = 0.02;

const stop = (message) => { console.error(message); process.exit(1); };

const [to, amountArg] = process.argv.slice(2);
if (!to || !StrKey.isValidEd25519PublicKey(to)) stop("Give the wallet address to top up (it starts with G).\nUsage: node ops/deployer/scripts/topup-usdc-testnet.mjs <G address> [XLM to swap]");
const xlm = Number(amountArg ?? 9000);
if (!Number.isFinite(xlm) || xlm < 1 || xlm > 9900) stop("XLM to swap must be between 1 and 9900.");

const server = new Horizon.Server(HORIZON);
const usdcOf = (account) => account.balances.find((b) => b.asset_code === "USDC" && b.asset_issuer === USDC_ISSUER);

// The wallet has to exist on testnet and be able to hold USDC, or the payment would fail.
const before = await server.loadAccount(to).catch(() => null);
if (!before) stop("That wallet does not exist on testnet yet. Give it some test XLM first.");
const line = usdcOf(before);
if (!line) stop("That wallet cannot hold USDC yet. Turn on dollars for it first (a trustline to Circle's testnet USDC).");

// What the exchange gives for this much XLM right now.
const paths = await server.strictSendPaths(Asset.native(), xlm.toFixed(7), [USDC]).call();
const best = paths.records.sort((a, b) => Number(b.destination_amount) - Number(a.destination_amount))[0];
if (!best || Number(best.destination_amount) <= 0) stop("Nobody on the test network is offering USDC for XLM right now. Try again later.");
const expected = Number(best.destination_amount);
if (Number(line.balance) + expected > Number(line.limit)) stop("That wallet's USDC limit is too low to receive this much.");
console.log(`Rate now: ${xlm} XLM buys about ${expected.toFixed(2)} test USDC.`);

// A throw-away account pays for the swap. Friendbot funds it with test XLM.
const payer = Keypair.random();
const funded = await fetch(`${FRIENDBOT}?addr=${payer.publicKey()}`);
if (!funded.ok) stop(`Friendbot could not fund the throw-away account (HTTP ${funded.status}). Wait a minute and try again.`);

const tx = new TransactionBuilder(await server.loadAccount(payer.publicKey()), { fee: String(Number(BASE_FEE) * 10), networkPassphrase: Networks.TESTNET })
  .addOperation(Operation.pathPaymentStrictSend({
    sendAsset: Asset.native(),
    sendAmount: xlm.toFixed(7),
    destination: to,
    destAsset: USDC,
    destMin: (expected * (1 - SLIPPAGE)).toFixed(7),
    path: best.path.map((p) => (p.asset_type === "native" ? Asset.native() : new Asset(p.asset_code, p.asset_issuer))),
  }))
  .setTimeout(120)
  .build();
tx.sign(payer);

try {
  const sent = await server.submitTransaction(tx);
  const after = usdcOf(await server.loadAccount(to));
  console.log(`Done. The wallet's test USDC went from ${line.balance} to ${after?.balance ?? "?"}.`);
  console.log(`https://stellar.expert/explorer/testnet/tx/${sent.hash}`);
} catch (e) {
  const codes = e?.response?.data?.extras?.result_codes;
  stop(`The swap did not go through${codes ? ` (${JSON.stringify(codes)})` : ""}. Nothing was sent to the wallet.`);
}
