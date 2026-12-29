# Senda contract deployer

Deploys `contracts/fee_splitter` and `contracts/job_escrow` (and optionally the experimental vault) to **Stellar testnet** and records a manifest. Mainnet is a printed plan only.

## Secrets policy

- The deployer's secret key **never** lives in this repo, in `.env` files, in the PDF, in logs, in CI artifacts, in Supabase, or in the browser bundle.
- It lives in the **Stellar CLI identity store**. Use `--secure-store` so the CLI keeps it in your OS keychain (Windows Credential Manager, macOS Keychain, Secret Service on Linux). If your CLI version lacks that flag, the key sits in the CLI's config folder in your user profile, still outside the repo.
- `ops/deployer/.env` holds **names and public addresses only**. The scripts refuse to read any variable named `*SECRET*`, `*SEED*` or `*PRIVATE*` from it.
- Testnet and mainnet use **different identities**. Never reuse the testnet deployer on mainnet.
- Nobody should ever paste a seed phrase or secret key into chat, an issue, or a document.

## One-time setup

```powershell
# 1. Tools
rustup target add wasm32v1-none
stellar --version            # install: see START_HERE.md section 1

# 2. Testnet deployer identity (secret stays in your keychain)
stellar keys generate senda-testnet-deployer --network testnet --fund --secure-store
stellar keys address senda-testnet-deployer   # public key, safe to share

# 3. Non-secret config
Copy-Item ops/deployer/.env.example ops/deployer/.env
# edit ops/deployer/.env: set TREASURY_ADDRESS and COMMUNITY_ADDRESS (they receive the fees)
```

## Deploy to testnet

```powershell
pnpm contracts:deploy:testnet      # = node ops/deployer/scripts/deploy-testnet.mjs
pnpm contracts:verify              # = node ops/deployer/scripts/verify.mjs
```
macOS/Linux/Git Bash can also run `ops/deployer/scripts/deploy-testnet.sh` and `verify.sh`.

The deploy script: refuses non-testnet networks > runs `cargo test` (stops on failure) > `stellar contract build` > records the wasm SHA-256 > resolves the XLM and USDC asset contracts > deploys `fee_splitter` with the treasury and community wallets > deploys `job_escrow` with its fees pointed at the splitter > writes `manifests/testnet-<timestamp>.json` > prints the `.env.local` lines to paste.

`verify.mjs` downloads the on-chain wasm and checks its SHA-256 equals the manifest, then reads `get_config` and the token allow-list by simulation (no fee).

## Current testnet deployment

| Contract | Id | Deployed |
|---|---|---|
| fee_splitter | `CAYT5ITMELZZRGSI3VXCLZYM4XUYLCVRGBIWNJN4POQFJXBCUMA4PG3J` | 2026-11-14 |
| job_escrow | `CAPHY7BPH7T374NWFHZSSYEU24URTGREWW7XNSPENKALSPUJFIFVDUUN` | 2026-10-24 |
| job_escrow with milestone jobs (not used by the app yet) | `CDMFQO557F366QGJB32FOAEBSGDLL3GGQVOMMF4QNCR6G3GNM5MC3SRN` | 2026-12-28 |
| creator_pay (not used by the app yet) | `CASKRMVBZUHLWUL5M54IITDIXFIJSWP66H2E7CHGCATFQO7DQK4FLI7C` | 2026-12-22 |
| handle_registry (not used by the app yet) | `CBRUZ6QCDXWA55MCDOPP732SQKYKFZX364T4FPIVAGLITT52OMRFHR5P` | 2026-12-25 |
| first handle_registry, replaced on 2026-12-25; called only by the Week 1 test page's "Registry 1" choice | `CDSHYJ6FPNIN32Z35WFXLOU4FUD2PSZ3IGKNU4BOBGCJ5ZXSTWDBBXLJ` | 2026-12-22 |
| usdc_earn_vault (not live in the app) | `CCHVH2MXKFSKC5WCWMGL3GGMPKA37UZTCJTUSLQMJDOKDFD6AOXURV67` | 2026-10-24 |

Platform wallets (testnet):

| Wallet | Address | Secret |
|---|---|---|
| Deployer: admin of all five contracts, escrow guardian and mediator | `GCWPFDF44ISIKDKC6I4KCV6LP3BHHG55JWGEZJE4NTI4O6Q4ZPGF66SX` | `secrets/testnet-deployer.secret` (git-ignored) |
| Treasury: 80% of every fee; also the faucet wallet | `GAJFQEBCRMK6REOVYEJRJKFFX3E5AONAO4M5HPL3SVPVQ7HLG5FYYNCO` | `secrets/faucet-treasury.secret`; also `FAUCET_TREASURY_SECRET` in `.env.local` |
| Community: 20% of every fee | `GAASQI4VUVKFQTV3Y2T7FX6LSRL4OXKKDLWKALJXPRUTTXVPFB2XLRF5` | `secrets/community-wallet.secret` |

All three have the testnet USDC trustline. Full records, transaction hashes and live checks: `manifests/testnet-2026-10-24T14-51-22-296Z.json` (escrow, vault), `manifests/testnet-2026-11-14T05-15-32-451Z.json` (fee splitter, escrow re-pointed) `manifests/testnet-2026-12-22T00-59-04-376Z.json` (creator pay, first handle registry) `manifests/testnet-2026-12-25T22-40-22-301Z.json` (the handle registry in use, with creator pay carried over unchanged) and `manifests/testnet-2026-12-28T01-43-52-582Z.json` (the escrow with milestone jobs and its three-milestone check, with the two above carried over unchanged).

The contracts of the weekly deliverables (`creator_pay`, `handle_registry` and the ones after them) were uploaded and deployed by the second deployer wallet (`GBTGV3H43OUNAL7UKRX3Q2NMHB3MCXUGDI6SOSCKQB7M5OAQRKWFLKMI`). It is the wallet used for those deployments and has no role in any of the contracts. Their admin is the deployer wallet above.

## Refilling the faucet wallet with test USDC

Circle's public faucet is one source of test USDC. When it is unavailable, the test network's own exchange is another: it holds a large XLM and USDC pool, and Friendbot gives test XLM for free.

```bash
node ops/deployer/scripts/topup-usdc-testnet.mjs GAJFQEBCRMK6REOVYEJRJKFFX3E5AONAO4M5HPL3SVPVQ7HLG5FYYNCO
```

The script makes a throw-away test account, has Friendbot fund it, swaps the XLM for USDC on the test network's exchange and delivers the USDC to the address given (here the treasury, which is also the faucet wallet). It reads no secret: the only key it uses is the throw-away account's, kept in memory for the run. Its addresses are testnet's, so it cannot touch mainnet. An optional second argument sets how much XLM to swap (default 9000).

### Daily automatic refill

The app also does this by itself once a day (`/api/cron/refill`, scheduled in `vercel.json`, code in `src/lib/server/refill.ts`). It runs only on the test network and only for the scheduler.

- USDC is bought only when the faucet wallet holds less than `FAUCET_REFILL_BELOW_USDC` (2,000 by default), and never more than `FAUCET_REFILL_DAILY_USDC` (10,000 by default) in any 24 hours. The count of what was already bought comes from the network's own records: every refill transaction carries the memo `senda refill`.
- The helper account is then closed into the faucet wallet, so the XLM it did not spend arrives there too. When only XLM is low (under `FAUCET_REFILL_BELOW_XLM`), the helper brings XLM alone.
- No key of the project is used. The faucet wallet only receives; the one key that signs belongs to the helper account and exists in memory for that run.
- `FAUCET_REFILL_ENABLED=false` switches it off.

## creator_pay and handle_registry

```bash
node ops/deployer/scripts/deploy-creators-testnet.mjs   # tests, build, deploy both, read back, write a manifest
node ops/deployer/scripts/prove-creators-testnet.mjs    # live checks with throw-away accounts, recorded in the manifest
node ops/deployer/scripts/check-wasm-hashes.mjs         # built wasm == the hashes in the manifests (also run by CI)

REDEPLOY_REASON="..." node ops/deployer/scripts/redeploy-handle-registry-testnet.mjs   # a new handle_registry only; the manifest names the one it replaces
node ops/deployer/scripts/prove-handles-testnet.mjs     # claim, rename (update), hand-over and release, recorded in the manifest
```

A deployed contract is not edited in place: upgrades belong to the admin and wait 7 days. When the registry's rules change, `redeploy-handle-registry-testnet.mjs` deploys a new one with the same admin and reserved names, carries `creator_pay` over unchanged, and records which contract it replaced and why. The handle registry was replaced this way on 2026-12-25, when `update` became a rename.

The deploy script points `creator_pay` at the fee splitter in the newest manifest (or `SOROBAN_FEE_SPLITTER_CONTRACT_ID`) and checks that it answers before deploying. Set `CONTRACT_ADMIN_ADDRESS` (a public G... address) to give the admin role to a wallet other than the one that deploys. `HANDLE_RESERVED` is a comma-separated list of names nobody may claim; the default is the app's reserved usernames plus Senda's own names.

The proof script lists a 10 XLM post shared 50 / 30 / 20, buys it and checks every balance; lists and buys a post shared between five people; then claims a handle, resolves it, and checks that a second claim and a claim for `senda` are refused. Every account it uses is made on the spot and funded by Friendbot.

Testnet rent is currently high: uploading the 18.8 KB escrow code cost about 235 test XLM, so keep the deployer funded (Friendbot) before redeploying.

## job_escrow with milestone jobs

```bash
node ops/deployer/scripts/deploy-milestones-testnet.mjs   # tests, build, deploy, read back, write a manifest
node ops/deployer/scripts/prove-milestones-testnet.mjs    # a three-milestone job with throw-away accounts, recorded in the manifest
```

The escrow with milestone jobs is a new contract next to the one the app uses: a deployed contract is not edited in place. The deploy script reads admin, guardian, mediator, fee collector, fee, review period and accepted tokens from the escrow in use and gives the new contract the same, then reads them back before it writes a manifest. The manifest names the contract it extends.

The proof script opens a job with milestones of 10, 20 and 30 test XLM between two throw-away accounts. Milestones 1 and 2 are funded, proven and approved. Milestone 3 is funded, proven and disputed by the client, and is left with the mediator. It checks the job's running totals, the contract's locked total and token balance, the freelancer's and the fee collector's balances, and that the network refuses: funding a milestone twice, a refund before the deadline, a claim before the review window ends, releasing a milestone twice, approving or giving up a disputed milestone, a split larger than the milestone, and the 30-day fallback before its time.

## Manifest fields

`release`, `network`, `networkPassphrase`, `deployerPublicKey`, `sourceCommit`, `deployedAt`, asset contract ids, and per contract: `contractId`, `wasmSha256`, `wasmHash`, `uploadTx`, `deployTx`, `explorer`, constructor arguments and a plain-language `permissions` summary. No secret material.

## Roles and permissions (fee_splitter)

| Role | Can | Cannot |
|---|---|---|
| admin | change fee rates (max 10% each), change fee recipients and shares (must total 100%), token allow-list, pause `pay`, propose/execute upgrade after a 7-day timelock, two-step admin handover | touch a payer's or recipient's funds |
| anyone | call `pay` for their own payment; call `distribute` to push job fees out to the recipients | redirect fees or change rates |

## Roles and permissions (job_escrow)

| Role | Can | Cannot |
|---|---|---|
| admin | change fee (new jobs only, max 10%), review period, roles, token allow-list; propose/execute upgrade after a 7-day timelock; two-step admin handover | move or release escrowed funds |
| guardian | pause **new funding** | stop refunds, approvals or dispute exits; move funds |
| mediator (snapshotted per job at funding) | split a **disputed** job between client and freelancer | pay itself or anyone else; act on jobs funded under a previous mediator |
| anyone | trigger refund after deadline (funds go to the client); the fallback for a dispute ignored 30 days (freelancer paid if proof was pending, else client refunded) | anything else |

Milestone jobs follow the same table, one milestone at a time: the admin's changes reach only jobs opened later, pause stops opening and funding only, the mediator (fixed when the job opens) can only split one disputed milestone between its client and freelancer, and anyone can trigger a milestone's deadline refund or its 30-day dispute fallback.

## Roles and permissions (creator_pay)

| Role | Can | Cannot |
|---|---|---|
| admin | two-step admin handover; propose/execute upgrade after a 7-day timelock | change a post, a price, a split or the fee splitter address; touch a payment; give or remove access |
| creator | list a post with its price and splits; stop or restart its sale | change the price or splits afterwards; remove access someone bought |
| buyer | buy a post once, paying exactly its price | be charged twice; be charged by anyone else's signature |
| anyone | read a post and who has access; extend a record's storage time (`keep_alive`) | anything else |

## Roles and permissions (handle_registry)

| Role | Can | Cannot |
|---|---|---|
| admin | reserve or free names nobody owns; two-step admin handover; propose/execute upgrade after a 7-day timelock | take, move, release or rename a handle someone owns |
| owner | rename the handle (`update`); `transfer` it (the new owner signs too); `release` it | own a second handle; rename again within 7 days of the last rename; point the handle at another address |
| anyone | claim a free, valid handle for themselves; `resolve`; extend a record's storage time (`keep_alive`) | claim for someone else; claim a reserved or taken handle, or a name left less than 30 days ago |

On mainnet, admin should be a multisig account (e.g. 2-of-3 on hardware wallets), with guardian and mediator as separate keys.

## Testnet to mainnet dry-run checklist

Run `pnpm contracts:mainnet-plan`. It prints this checklist and the exact commands; it executes nothing.

1. Independent audit of `job_escrow` done, findings fixed, audited wasm SHA-256 recorded.
2. `verify.mjs` passes on testnet for the exact release commit.
3. Full testnet E2E: fund, proof, revision, approve, claim after review, refund after deadline, freelancer cancel, dispute + mediator resolve, mutual settlement, stale dispute.
4. Mainnet admin multisig created and tested; guardian and mediator keys separate.
5. Mainnet USDC issuer copied from Circle's official documentation (not the testnet one).
6. Legal review: escrow, fees, mediation terms, licensing in launch markets.
7. `FAUCET_ENABLED=false`, `USDC_AUTO_EARN_ENABLED=false` unless separately approved.
8. Written sign-off from the project owner with date and commit hash.

## Rollback and pause procedure

1. **Incident**: guardian calls `pause` (`stellar contract invoke --id <C...> --source <guardian> --network <net> -- pause --by <guardian G...>`). New funding stops immediately. Existing jobs can still be approved, refunded, cancelled or resolved, so no funds are trapped.
2. **Fix**: build the patched wasm, get it reviewed, upload it, and `propose_upgrade --wasm_hash <hash>`. Users have 7 days to exit before `execute_upgrade` can run. `cancel_upgrade` aborts.
3. **App side**: set `SOROBAN_JOB_ESCROW_CONTRACT_ID` to the old contract until the fix is live; the UI keeps reading on-chain state for existing jobs.
4. **Resume**: admin calls `unpause` after the fix is verified with `verify.mjs`.
