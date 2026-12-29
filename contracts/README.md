# Senda Soroban contracts

| Crate | Purpose | Status |
|---|---|---|
| `shared` | Checked fee math, TTL constants, upgrade record | tested |
| `fee_splitter` | Pays the recipient and splits Senda's fee between the treasury and community wallets in one transaction (`pay`); pays out job fees the escrow sends it (`distribute`, open to anyone) | 13 tests incl. property tests; live on testnet |
| `job_escrow` | Funded freelance escrow: proof, revision, approve, refund, dispute, timelocked upgrade, guardian pause (new funding only). Its fee goes to `fee_splitter`. Also milestone jobs (`milestones.rs`): one job paid in stages, each milestone funded, proven, approved, refunded or disputed on its own | 47 tests incl. property tests (23 single-payment, 24 milestone); live on testnet, milestone jobs not used by the app yet |
| `creator_pay` | Paid posts with up to 5 co-creators: `list_post`, `purchase`, `has_access`. Every payment goes through `fee_splitter.pay`; the contract never holds money | 17 tests incl. property test; live on testnet, not used by the app yet |
| `handle_registry` | Usernames on Stellar: `claim`, `resolve`, `transfer` (both sign), owner-only `update` (a rename), `release` | 18 tests incl. property tests; live on testnet, not used by the app yet |
| `usdc_earn_vault` | Pooled share vault over an audited Blend v2 pool. **Unaudited: testnet only.** When `SOROBAN_USDC_EARN_VAULT_CONTRACT_ID` is set the app's Earn goes through it; otherwise users supply to Blend directly. | 7 tests incl. property test; mainnet blocked unless `EARN_VAULT_AUDITED=true` |

The treasury and community wallets are plain Stellar accounts (use multisig accounts on mainnet). `fee_splitter` only ever sends to them; it never holds user money.

## Commands

```bash
cargo test                       # native unit + property tests
stellar contract build           # builds target/wasm32v1-none/release/*.wasm
node ../ops/deployer/scripts/check-wasm-hashes.mjs   # built wasm == code deployed on testnet
```

`stellar contract build` needs the `wasm32v1-none` target: `rustup target add wasm32v1-none`.

## CI

`.github/workflows/contracts.yml` runs on every push and pull request that touches the contracts. It has two jobs: every contract test (`cargo test --locked`), and a rebuild of the wasm that is compared with the hashes recorded at deployment. The rebuild uses Rust 1.97.0 and Stellar CLI 28.1.0, the versions the deployed code was built with, and the CLI download is checked against a pinned SHA-256. The workflow has read-only access and never deploys or holds a key.

## Escrow invariants (enforced by tests)

1. Only allow-listed tokens; exactly `amount` is pulled from the client when funding.
2. Job ids are `sha256(client_xdr || salt)` computed on-chain, so nobody can squat another client's job; an id funds once and a terminal job never pays again.
3. For every terminal job: `paid_freelancer + paid_fee + refunded_client == amount`.
4. `total_locked(token) == contract token balance == sum of open job amounts` after every call.
5. No function lets admin, guardian or mediator route escrowed funds to themselves. The mediator is snapshotted per job at funding and only splits between client and freelancer. (The admin can still upgrade code after a 7-day public timelock: use a multisig.)
6. Pause blocks new funding only. Approve, refund, cancel and dispute exits keep working.
7. Fee is snapshotted at funding (max 10%); later fee changes do not touch existing jobs.
8. Upgrades are two-step with a 7-day timelock; admin handover is two-step.
9. Proof must arrive by the deadline. If the client ignores submitted proof for the review window, the freelancer can claim. If no proof arrives by the deadline, anyone can trigger the refund to the client. If the mediator ignores a dispute for 30 days, anyone can trigger the fallback: freelancer paid if proof was pending review when the dispute opened, otherwise client refunded.
10. Settlement proposals are cleared whenever the job changes state (new proof, revision, dispute).

## Milestone job invariants (enforced by tests)

Milestone jobs are in `job_escrow/src/milestones.rs`, tested in `test_milestones.rs`. The single-payment code and its tests (`test.rs`) are not changed by them.

1. Opening a job records the plan (1 to 10 milestones, each with an amount above zero and a deadline in the future) and moves no money. Only allow-listed tokens.
2. A milestone is funded once, by the client, with exactly its amount, in any order, before its deadline.
3. Each milestone runs the single-payment steps on its own: proof by the deadline, revision (at most 5, each extends that milestone's deadline), approval, claim after the review window, refund after the deadline when no proof is waiting, giving up by the freelancer, dispute, mediator split, 30-day fallback.
4. One milestone never moves another's money. A dispute, refund or release on one leaves the others exactly as they were.
5. For every finished milestone: `paid_freelancer + paid_fee + refunded_client == amount`. An open milestone has paid nothing.
6. Partial-release accounting for the job, after every call: `funded == paid_freelancer + paid_fee + refunded_client + locked`, and each of those equals the sum over its milestones.
7. `total_locked(token) == contract token balance` counts single-payment and milestone money together, after every call, for any order of calls.
8. Fee, review window and mediator are fixed when the job opens; later admin changes do not reach it. The fee is paid to whoever collects fees at the time of the payout, as for single-payment jobs.
9. Job ids are `sha256(client_xdr || salt || "milestones")`: nobody can squat another client's id, and a milestone job never shares an id with a single-payment job. Each kind is reachable only through its own functions.
10. Pause blocks opening and funding only. Every way out keeps working.
11. No function lets admin, guardian or mediator route a milestone's money to themselves.

Not in milestone jobs: the mutual settlement proposal (`propose_settlement`) stays a single-payment feature.

## Fee splitter invariants (enforced by tests)

1. `pay` moves exactly `amount` out of the payer: recipient share + every fee share = amount. The contract's own balance is never used.
2. The fee rate is read from the contract by payment kind (send, tip, purchase) and capped at 10%.
3. Fee shares always total 100%; the last recipient absorbs rounding dust, so nothing is lost.
4. Only allow-listed tokens. Only the payer can authorise a `pay`.
5. `distribute` hands out the contract's whole balance by share and can be called by anyone, even while `pay` is paused.
6. Only the admin can change rates, recipients or tokens; admin handover is two-step; upgrades wait 7 days.

## Creator pay invariants (enforced by tests)

1. A purchase takes exactly `price` from the buyer. Co-creators and fee recipients together receive exactly `price`. The contract's balance and the fee splitter's balance stay at zero.
2. Money only moves through `fee_splitter.pay`, straight from the buyer to each destination. The fee rate, fee recipients, allowed tokens and pause switch are the splitter's.
3. Splits total 100%, have 1 to 5 distinct recipients with a share above zero, and are fixed at listing. The price is fixed too, and must be large enough that every co-creator is owed at least the smallest unit. The last co-creator absorbs rounding dust.
4. A post id is `sha256(creator_xdr || salt)` computed on-chain, so nobody can take or block another creator's id.
5. A buyer pays for a post at most once. The creator and co-creators have access without paying and cannot buy their own post.
6. A purchase is all or nothing: if any payment fails (not enough money, splitter paused), nobody is paid and no access is given.
7. Only the buyer can authorise a purchase. Only the creator can list a post or stop its sale, and stopping a sale never removes access already bought.
8. The admin has no function that touches a post, a price, a split, a payment or anyone's access. The fee splitter address is fixed at deployment. Admin handover is two-step; upgrades wait 7 days.

## Handle registry invariants (enforced by tests)

1. A handle is 3 to 20 characters of `a-z`, `0-9` and `_`, checked on-chain: the same rule as Senda usernames. No capitals and no other characters, so two handles can never look alike.
2. A handle has at most one owner and an account owns at most one handle. The first valid claim wins. Reserved and taken handles cannot be claimed.
3. A handle always pays its owner: `resolve` returns the owner, and there is no way to point a handle at another address.
4. Only the owner can rename a handle with `update` or `release` it. Nobody can claim on behalf of someone else.
5. A rename follows the rules of a claim (valid, not reserved, not taken, not cooling down). A handle can be renamed straight after it is claimed, then again only 7 days after its last rename. A transfer does not restart that wait.
6. `transfer` needs the owner's and the new owner's signatures. The handle then pays the new owner, and the old owner has no say over it.
7. A name that is given up, by `release` or by renaming away from it, cannot be claimed by anyone for 30 days, including the person who left it.
8. The admin can reserve or free names nobody owns and nothing else: no function lets it take, move or rename a handle someone owns. Admin handover is two-step; upgrades wait 7 days.

Known limits of both: records are kept alive for 90 days at a time and anyone can extend them with `keep_alive` (an expired record is archived, not deleted, and can be restored). A handle claim is first come, first served, and a pending claim is public before it lands, so someone could claim the same name first; the registry never moves money. The 7-day wait between renames belongs to a handle, not to an account: releasing a handle and claiming a new one is not a rename and is not held back by it. Each name left either way is locked for 30 days, so an account can keep names out of use for 30 days at a time at the cost of the network fees.

## Vault invariants (enforced by tests)

1. Yield only comes from the strategy's b_rate. New deposits never raise existing users' value.
2. Strategy losses reduce every share's value pro rata.
3. Shares are minted from the amount the strategy actually credited (protects against rounding/donation games).
4. Without strategy accrual, nobody withdraws more than they deposited.
5. Pause blocks deposits only; withdrawals stay open (subject to pool liquidity).
