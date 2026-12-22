# Security model and threat review

## Trust boundaries
- **Identity**: Privy. Every API call verifies the Privy access token server-side; the Privy user id is never taken from the request body. Profile mapping lives in `profile_private` (invisible to clients).
- **Money**: the user's Privy wallet signs; the Stellar ledger and the escrow contract are the authority. The database is a cache.
- **Server**: builds transactions, stores the exact XDR, and only submits a signature that verifies against the stored hash (`attachSignature`). The client receives only the hash and a human summary.

## Threats and mitigations
| Threat | Mitigation |
|---|---|
| Replay / double submit | `prepared -> submitted` is a guarded UPDATE; Stellar sequence numbers and time bounds make each envelope single-use |
| Double entitlement / double tip credit | `confirm_purchase` / `confirm_tip` SQL functions update `pending -> confirmed` once; unique `(profile_id, product_id)` entitlement; tested |
| Fee misrouting | Fees are split on-chain by `fee_splitter`: the rate (max 10%) and recipients are read from the contract, never from the request; `pay` moves exactly the stated amount and nothing passes through the contract's own balance; the server shows the split before the user confirms |
| Fees stuck | `distribute` is open to anyone and keeps working when `pay` is paused |
| Duplicate side effects | Confirmation effects run once per intent (guarded `effects_applied_at` claim); purchase/tip SQL guarded; a second paid purchase becomes `duplicate` + refund notice |
| Impersonated usernames | Handles resolve only to wallets whose ownership the server confirmed via Privy's API; reserved names blocked |
| Malicious token / wrong network | Escrow token allow-list; passphrase checked against network; USDC SAC id derived and compared |
| Escrow seizure | No admin path moves funds; mediator snapshotted per job and can only split between the two parties; pause blocks funding only; upgrades timelocked 7 days (admin must be multisig) |
| Job id squatting | On-chain id = sha256(client address XDR, salt); server verifies on-chain client/freelancer/token/amount before trusting a record |
| Late proof blocking refund | `submit_proof` rejected after the deadline |
| Free 50% via stale dispute | Fallback depends on state: pending proof -> freelancer, otherwise -> client |
| Client ghosting / freelancer ghosting / mediator absent | Claim after review window; refund after deadline; state-based fallback after 30-day stale dispute |
| Reentrancy | Soroban forbids re-entry; contracts update state before token transfers |
| Storage TTL expiry | Instance and persistent entries extended on every read/write (30/120 days) |
| Storage bloat / spam | Rate limits (Postgres-backed), size caps on posts, messages, uploads; upload paths chosen by the server |
| Uncertain submission | Never re-sign; intent stays `submitted`; reconciler resolves the original hash; classic tx marked failed only after max time passes |
| CSRF | Bearer-token auth (no ambient cookies) + Origin check on mutations |
| XSS / clickjacking | React escaping, CSP, `X-Frame-Options: DENY`, `frame-ancestors 'none'`; SVG/HTML uploads refused |
| Live updates showing other people's data | The browser signs in to Supabase's live service with a one-hour token minted by Senda's server for that profile, supplied through the client's `accessToken` so the library keeps it; row-level security then decides which messages, reactions and notifications are pushed |
| Secret leakage | Server-only env (`server-only` imports), `pnpm check:secrets` bundle scan, deployer key in OS keychain |
| Test swap pool drained or misused (testnet) | The pool key signs only: on the test network; a transaction the server built and stored; that is exactly "user pays pool, pool pays user" in XLM and USDC, re-read from the stored bytes before signing (`readDeskTx`); whose pay-out is within 2% of the live price at signing; inside per-person and total daily limits that are re-counted after the swap is claimed; and above a reserve. The pool is never the transaction source, so its sequence number is not used. Without its signature the network fails the whole transaction. Unit, live and tamper tests cover each rule |
| Faucet abuse | One profile per verified email, signup grant once, per-asset cooldown window enforced by a unique key, per-IP daily limit, daily treasury cap, balance check, mainnet hard-off |
| Private content leakage | Premium body in a separate RLS-protected table; premium/chat files in private buckets served by 5-10 minute signed URLs after entitlement/membership checks |

## Known gaps before mainnet
- Independent audit of `job_escrow`, `fee_splitter`, `creator_pay` and `handle_registry` (and of `usdc_earn_vault` if ever used).
- `creator_pay` and `handle_registry` are deployed on testnet and tested, but the app does not call them yet, so they have had no real use. `creator_pay` sends every payment through `fee_splitter`, so it trusts that contract and its admin: fee rates (capped at 10%), fee recipients and the pause switch apply to it. In `handle_registry` a claim is first come, first served and a pending claim is public before it lands, so a name can be taken by someone faster; the admin can also reserve a free name. Neither can move a handle someone already owns. Records in both are kept alive 90 days at a time and need `keep_alive` (open to anyone) to stay readable without a restore.
- `fee_splitter` admin is a single key that can change fee recipients and rates (capped at 10%); use a multisig. If a fee recipient loses its USDC trustline, USDC payments through the contract fail until it is restored or the recipients are changed.
- Upload malware scanning (hook point: `/api/uploads` + attachment registration) is not implemented.
- CSP uses `'unsafe-inline'` for scripts (Next.js bootstrap); move to nonces for stricter policy.
- Mediator is a single key; use a multisig or a mediator panel for production.
- Escrow payouts are push-based: if a party removes their trustline or is frozen by the issuer, settlement paths that pay them revert until fixed. Pull-based withdrawals would remove this.
- Faucet (testnet): daily-cap check is not atomic and concurrent treasury sends can collide on sequence numbers; pending claims are not reconciled.
- Wallet addresses are publicly linked to usernames (required for pay-by-username), which links profiles to on-chain history.
- Anomaly monitoring/alerting is limited to audit logs and the Admin page.
- Milestone jobs depend on Trustless Work: its API builds the transactions and its contracts hold the money. Senda checks each transaction before it is signed (`assertSafeEscrowTx`), but has not audited those contracts. The escrow admin and dispute resolver are single Senda keys; the admin can change an escrow's settings. Use multisigs, and get an independent review of this integration, before real money.
- Chat typing and "seen" signals travel as live broadcast signals on the conversation's channel. They carry a profile id and nothing else, are never stored, and are not access-checked by Supabase: someone who knew a conversation's id and the public key could send a false "typing" signal. A "seen" signal only makes the app ask the server again; the checks themselves come from `last_read_at`, which only the server writes for the signed-in member. Private channels would close the gap and need Realtime Authorization policies.
- Milestone escrows have no automatic refund at the deadline; an undelivered milestone is settled through a dispute.
- Prices are display estimates everywhere except test-network swaps with the test swap pool, which are done at the live price. A wrong price there could cost the pool test money, up to the daily limits; prices older than 20 minutes, or far from normal (XLM outside $0.005 to $20, USDC outside $0.95 to $1.05), turn the pool off. On mainnet a wrong or stale price cannot move money, but it can mislead; values older than 30 minutes are hidden.
- Test swap pool (testnet): its key is the faucet key, held as a server secret. The server signs with it automatically, inside the rules above. Two swaps from one person sent at the same instant that together pass a limit are both refused. Because the test exchange's prices are far from the market, anyone can trade between that exchange and the pool and take test money from it; the daily limits and the reserve bound this (at most the daily total, 150 US dollars of test money by default), and the pool's balances are on the Admin page. The pool does not exist on mainnet; a mainnet version would need its own design and audit.
