# Senda

**Send money. Share moments.**

[![Contracts](https://github.com/MikenISATU/Senda/actions/workflows/contracts.yml/badge.svg?branch=main)](https://github.com/MikenISATU/Senda/actions/workflows/contracts.yml)

Senda is a social wallet. You sign in with your email, follow people, post, and pay: send or request money by username, tip a post, sell a paid post, or hire someone with the payment held safely until the work is approved.

It runs on the Stellar test network today. Balances are free test money with no real value.

- [How Senda works](#how-senda-works)
- [Architecture](#architecture)
- [Where the money goes](#where-the-money-goes)
- [Smart contracts](#smart-contracts)
- [Stellar ecosystem tools](#stellar-ecosystem-tools)
- [Wallets](#wallets)
- [Deployment record](#deployment-record)
- [Run it yourself](#run-it-yourself)
- [Project layout](#project-layout)
- [Week 1 deliverable](#week-1-deliverable)
- [Week 2 deliverable](#week-2-deliverable)
- [Status and roadmap](#status-and-roadmap)
- [Team](#team)
- [Contact](#contact)

## How Senda works

| You do this | What happens |
|---|---|
| Sign in with your email | A wallet is created for you. No passwords or seed words. Only you can approve a payment from it. |
| Pick a username | Friends pay `@you` instead of a long wallet address. |
| Send or request money | Pay anyone by username from your wallet. |
| Pay or request in a chat | In a one-to-one chat, the money button lets you **Pay** the other person or **Request** money from them. A payment leaves a short receipt line in the chat. A request shows a **Pay** button to the other person and turns into **Paid** once the money lands. |
| Swap | Change XLM to USDC or back inside your own wallet at the live market price. You see the exact amounts first, and Senda takes no fee. There is a daily limit; over it, a short pop-up says so before anything happens. |
| Tip a post | The creator is paid straight away. |
| Sell a post | Mark a post as Premium and set your own price in USDC. The post stays visible to everyone; buyers become owners. Bidding is planned for later. |
| Apply for a job | Open a job, say why you're a fit and, if you like, name your price. The client sends an offer, you open the job to accept it, and it then shows under your jobs. |
| Hire someone | You lock the payment before work starts. It is released when you approve the work, refunded if the deadline passes with nothing delivered, or split by a mediator if you disagree. |
| Hire by milestone | Split a job into parts, each with its own amount. You lock the total once, then approve and pay each part as it is delivered. A disagreement freezes only that part. Held by a [Trustless Work](https://www.trustlesswork.com) escrow. |
| See your activity | The wallet lists every movement of your money: sends, payments received, tips, post purchases and sales, swaps and job payments, each with who it was with and what it was for. |
| See what it is worth | Balances, amounts and swaps show their value at the live market price, in dollars or another currency you pick. Prices come from the [Reflector](https://reflector.network) oracle, with GeckoTerminal and CoinGecko as back-ups. |
| See typing and seen in a chat | Three dots show while the other person is typing. Your own messages show one check when sent and two checks once the other person has opened the chat. A tab left in the background does not count as seen. |
| React | Tap the heart on a post, or pick one of six reactions. In a chat, react to any message. One reaction per person: tap it again to take it back, tap another to swap. |
| Get notified | The bell shows how many notifications are new. The number goes up the moment something arrives and clears when you open Notifications. |

Every payment follows the same steps:

1. The server builds the exact transaction and shows you a plain summary: who gets what, and the fees. Technical facts, such as contract addresses and the transaction reference, stay available under "More details" and "Receipt".
2. Your wallet signs it. The server never holds your key and cannot sign for you.
3. The server checks the signature matches the transaction it built, then sends it to the network.
4. Nothing in the app is marked as paid until the network confirms it.

Amounts are written short everywhere, in notifications too: `2 USDC`, not `2.0000000 USDC`.

Senda never holds user money. Payments go wallet to wallet, and job payments sit in a public contract that Senda cannot withdraw from.

## Architecture

How the parts fit together. People only ever touch the web app; everything else works behind it.

```mermaid
flowchart TD
    U["User<br/>phone, tablet or desktop browser"] --> W["Senda web app<br/>Next.js, hosted on Vercel"]
    P["Privy<br/>login and the user's wallet key"]
    W <-->|"email sign-in,<br/>approves each payment"| P
    W -->|"requests"| S["Senda server<br/>API routes"]
    T["Scheduled check<br/>confirms payments,<br/>pays out job fees"] --> S
    S -->|"profiles, posts, chats,<br/>jobs, payment records"| D[("Supabase<br/>database and file storage")]
    S -->|"job payments"| J
    S -->|"sends, tips,<br/>post sales"| F
    S -->|"reads market prices"| O
    S <-->|"milestone jobs: asks for each<br/>transaction, unsigned"| TW["Trustless Work API"]
    S -->|"milestone payments,<br/>after Senda checks them"| M

    subgraph N["Stellar testnet"]
        J["job_escrow contract<br/>holds job payments"]
        F["fee_splitter contract<br/>pays people and splits the fee"]
        J -->|"job fee"| F
        O["Reflector oracle<br/>market prices"]
        M["Trustless Work escrow<br/>one per milestone job"]
    end

    M -->|"milestone approved"| FL
    M -->|"dispute split"| CL

    J -->|"work approved"| FL["Freelancer's wallet"]
    J -->|"refund or dispute split"| CL["Client's wallet"]
    F -->|"amount minus fee"| R["Recipient's wallet"]
    F -->|"80% of the fee"| TR["Treasury wallet"]
    F -->|"20% of the fee"| C["Community wallet"]
```

What each part does:

| Part | Job |
|---|---|
| Web app | The screens: feed, chats, wallet, jobs, settings. |
| Privy | Email sign-in and the user's wallet. Only the user can approve a payment; Senda never sees the key. |
| Senda server | Checks who is asking, builds each transaction, verifies the signature, sends it to Stellar once signed, and records the result. |
| Supabase | Stores profiles, posts, messages, jobs and payment records, plus uploaded photos. |
| `fee_splitter` | Pays the recipient and splits Senda's fee between treasury and community in one step. |
| `job_escrow` | Holds a job payment until the work is approved, refunded or settled. |
| Reflector oracle | Publishes market prices on Stellar every 5 minutes. Senda only reads it. |
| Trustless Work | Builds the escrow transactions for milestone jobs and runs the escrow contract that holds the money. It never signs anything. |
| Scheduled check | Re-checks pending payments and pays out collected job fees. |

A payment, step by step:

```mermaid
sequenceDiagram
    actor User
    participant App as Senda web app
    participant Server as Senda server
    participant Wallet as Privy wallet
    participant Stellar as Stellar contracts
    participant DB as Supabase

    User->>App: Tap Send, Tip, Buy or Fund job
    App->>Server: Ask to prepare the payment
    Server->>Stellar: Build and test-run the transaction
    Server->>DB: Save it as "prepared"
    Server-->>App: Summary: who gets what, and the fee
    User->>App: Confirm
    App->>Wallet: Sign
    Wallet-->>App: Signature
    App->>Server: Send the signature
    Server->>Server: Check it matches the prepared transaction
    Server->>Stellar: Submit
    Stellar-->>Server: Confirmed
    Server->>DB: Mark as paid, notify the recipient
    Server-->>App: Done
```

## Where the money goes

Senda takes a small fee, and the fee is split on-chain by Senda's own contract:

| Payment | Fee | Recipient gets |
|---|---|---|
| Send, pay in a chat, or pay a chat request | 0.5% | 99.5% |
| Tip | 2.5% | 97.5% |
| Paid post | 2.5% | 97.5% |
| Job payout | 2.5% | 97.5% |

Every fee is split the same way: **80% to the treasury wallet, 20% to the community wallet.**

Example, a 10 USDC tip:

```
payer sends 10.00 USDC
   ├─ 9.75  → creator
   ├─ 0.20  → treasury   (80% of the 0.25 fee)
   └─ 0.05  → community  (20% of the 0.25 fee)
all in one transaction: either every part happens, or none does
```

Job fees take one extra step: the job escrow sends its fee to the fee contract, and the fee contract pays it out to the same two wallets. Anyone can trigger that payout; Senda's server does it automatically.

The fee rates and the two recipient wallets are stored in the contract, so anyone can read them and no payment request can change them.

Milestone jobs charge 2% on each payout. Trustless Work only accepts a whole-number percentage, so Senda's 2.5% is rounded down for milestone jobs, never up. That fee is taken by the Trustless Work escrow and paid to the treasury wallet in the same transaction as the payout. It does not pass through `fee_splitter`, so it is not split 80/20 on-chain.

## Smart contracts

Written in Rust for Soroban (Stellar's smart contract platform). Source is in [`contracts/`](contracts/).

### `fee_splitter` (pays people and splits the fee)

`CAYT5ITMELZZRGSI3VXCLZYM4XUYLCVRGBIWNJN4POQFJXBCUMA4PG3J` · [view on explorer](https://stellar.expert/explorer/testnet/contract/CAYT5ITMELZZRGSI3VXCLZYM4XUYLCVRGBIWNJN4POQFJXBCUMA4PG3J)

- `pay(from, to, token, amount, kind)` sends the recipient their share and the fee to the treasury and community wallets, in one step. Used for sends, chat payments and requests, tips and paid posts.
- `distribute(token)` pays out job fees that the escrow sent to the contract. Anyone can call it.
- Rules it enforces: exactly `amount` leaves the payer, the fee is capped at 10%, shares always total 100%, only USDC and XLM are accepted, and the contract never keeps a payment.
- The admin can change the fee rates (within the cap) and the recipient wallets, and can pause `pay`. The admin cannot touch anyone's payment. Upgrades wait 7 days.

### `job_escrow` (holds job payments)

`CAPHY7BPH7T374NWFHZSSYEU24URTGREWW7XNSPENKALSPUJFIFVDUUN` · [view on explorer](https://stellar.expert/explorer/testnet/contract/CAPHY7BPH7T374NWFHZSSYEU24URTGREWW7XNSPENKALSPUJFIFVDUUN)

- The client locks the payment. The freelancer submits proof of work. The client approves and the freelancer is paid, minus the fee.
- If the client goes quiet after proof is submitted, the freelancer can claim after the review period (7 days).
- If no work arrives by the deadline, anyone can trigger the refund to the client.
- In a dispute, a mediator can only split the money between the client and the freelancer. Nobody at Senda can send it anywhere else.
- Pausing only stops new jobs. Money already locked can always be released, refunded or settled.

**With milestone jobs** (Week 2): `CDMFQO557F366QGJB32FOAEBSGDLL3GGQVOMMF4QNCR6G3GNM5MC3SRN` · [view on explorer](https://stellar.expert/explorer/testnet/contract/CDMFQO557F366QGJB32FOAEBSGDLL3GGQVOMMF4QNCR6G3GNM5MC3SRN)

The same contract, extended so one job can be paid in stages. It is a new deployment with the same roles, fee, review period and tokens as the one above, which the app keeps using until the milestone screens are integrated.

- The client opens a job with up to 10 milestones, each with its own amount and deadline. Opening moves no money.
- Each milestone is funded on its own, once, with exactly its amount. The freelancer submits proof for it, and the client approves it and that milestone is paid, minus the fee.
- The review period and the deadline refund work per milestone: the freelancer can claim a milestone the client ignores for 7 days, and anyone can return a milestone to the client after its deadline if no proof is waiting.
- A dispute covers one milestone. The mediator can only split that milestone between the client and the freelancer; the other milestones carry on.
- The job keeps running totals, and at every moment: paid in = paid to the freelancer + fee + returned to the client + still held.
- A single-payment job is the same code as before. The earlier single-payment tests pass without a line changed.

### `creator_pay` (paid posts shared between co-creators)

`CASKRMVBZUHLWUL5M54IITDIXFIJSWP66H2E7CHGCATFQO7DQK4FLI7C` · [view on explorer](https://stellar.expert/explorer/testnet/contract/CASKRMVBZUHLWUL5M54IITDIXFIJSWP66H2E7CHGCATFQO7DQK4FLI7C)

- `list_post(creator, salt, token, price, splits)` puts a post up for sale and says how the price is shared: 1 to 5 people, shares totalling 100%. The price and the shares are fixed once listed.
- `purchase(buyer, post_id)` charges the buyer the price once. Each co-creator is paid their share through `fee_splitter.pay`, so the fee rate and the 80/20 fee split are the same as for every other payment. Everyone is paid in one transaction, or nobody is.
- `has_access(post_id, user)` is true for the creator, the co-creators and anyone who bought the post.
- Rules it enforces: exactly the price leaves the buyer, nobody pays twice, creators cannot buy their own post, and the contract never holds money.
- The admin can hand over the admin role and upgrade after 7 days. The admin cannot change a post, a price, a split, a payment or anyone's access.

### `handle_registry` (usernames on Stellar)

`CBRUZ6QCDXWA55MCDOPP732SQKYKFZX364T4FPIVAGLITT52OMRFHR5P` · [view on explorer](https://stellar.expert/explorer/testnet/contract/CBRUZ6QCDXWA55MCDOPP732SQKYKFZX364T4FPIVAGLITT52OMRFHR5P)

- `claim(owner, handle)` takes a free handle. Handles follow the same rule as Senda usernames: 3 to 20 characters of `a-z`, `0-9` and `_`. One handle per account.
- `resolve(handle)` returns the address to pay, which is always the handle's owner.
- `update(handle, new_handle)` renames a handle. Only the owner can. The new name must be free, as for a claim. The old name is locked for 30 days, and the handle can be renamed again 7 days after its last rename.
- `transfer(handle, new_owner)` needs both the owner's and the new owner's signature, and the handle then pays the new owner.
- `release(handle)` gives a handle up. Nobody can claim it for 30 days, so a payment to a name someone just gave up does not reach a stranger.
- The admin can reserve names nobody owns (`senda`, `admin`, `support` and so on) and cannot take, move or rename a handle someone owns. Upgrades wait 7 days.

This registry replaced the first one (`CDSHYJ6FPNIN32Z35WFXLOU4FUD2PSZ3IGKNU4BOBGCJ5ZXSTWDBBXLJ`, deployed 2026-12-22) on 2026-12-25. In the first one `update` changed the address a handle pays; it now renames the handle, and a handle always pays its owner. A deployed contract cannot be edited, so the change is a new contract at a new address. The first one is still on testnet and nothing here calls it.

Both are deployed and tested on testnet. The app does not call them yet: paid posts in the app still pay a single creator through `fee_splitter`, and usernames still live in the database.

### `usdc_earn_vault` (savings, not live)

`CCHVH2MXKFSKC5WCWMGL3GGMPKA37UZTCJTUSLQMJDOKDFD6AOXURV67` · [view on explorer](https://stellar.expert/explorer/testnet/contract/CCHVH2MXKFSKC5WCWMGL3GGMPKA37UZTCJTUSLQMJDOKDFD6AOXURV67)

An experimental savings vault. It is deployed on testnet but switched off in the app, has not been audited, and has never held a deposit.

### Tests

104 contract tests, including property tests that check money is never created or lost: `creator_pay` 17, `handle_registry` 18, `fee_splitter` 13, `job_escrow` 47 (23 for single-payment jobs, 24 for milestone jobs), `usdc_earn_vault` 7, shared math 2. Run them with `pnpm contracts:test`.

Every push that touches the contracts runs them on GitHub Actions ([Contracts workflow](https://github.com/MikenISATU/Senda/actions/workflows/contracts.yml)). The same workflow rebuilds each contract and fails if the result is not byte for byte the code deployed on testnet, so the addresses above always match this repository.

`pnpm test:live` runs every payment and job step on testnet using the same server code the app uses: send, tip, buying a Premium post, and a job that is funded, delivered, revised, approved, refunded, cancelled, settled by agreement and ruled on by the mediator, in both XLM and USDC. It also reads live prices from Reflector, swaps both ways with a throw-away test swap pool at the market price, reads the money a wallet or contract holds straight from the token contracts and, with a Trustless Work API key, runs a whole milestone job. A recorded run from 14 November is in [`ops/deployer/manifests/live-check-2026-11-14.txt`](ops/deployer/manifests/live-check-2026-11-14.txt).

## Stellar ecosystem tools

Senda builds on two tools from the Stellar ecosystem instead of rebuilding them.

### Reflector (price oracle)

[Reflector](https://reflector.network) publishes market prices on Stellar. Senda reads two of its public testnet feeds, both priced in US dollars and updated every 5 minutes:

| Feed | Contract | Used for |
|---|---|---|
| Crypto prices | [`CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) | What XLM and USDC are worth |
| Exchange rates | [`CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W`](https://stellar.expert/explorer/testnet/contract/CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W) | Showing values in other currencies |

Where it shows up:

- **Wallet.** Each balance shows its value, and you choose the currency.
- **Send and post a job.** The amount you type shows its value as you type.
- **Swap.** On the test network a swap is done at the live market price itself (see "Swaps on the test network" below). When a swap uses Stellar's exchange instead, the exchange price is shown next to the market price, on the form and again on the review screen, and a swap more than 3% worse than the market price gets a clear warning before you approve it.

How it is built ([`src/lib/server/oracle.ts`](src/lib/server/oracle.ts)):

- Reads are contract simulations (`lastprice`, `decimals`, `assets`). Nothing is signed or submitted, and it costs nothing.
- The list of currencies comes from the oracle itself, so a new currency appears in Senda as soon as Reflector lists it. On testnet today that is EUR, GBP, CHF, CAD, MXN, ARS, BRL and THB. The Philippine peso is not on the testnet feed yet.
- Prices are refreshed every 30 seconds while the app is open.
- **Back-up sources.** If Reflector has no price from the last 15 minutes, Senda asks [GeckoTerminal](https://www.geckoterminal.com/stellar/pools) for the price of the real XLM and USDC tokens on Stellar, and then [CoinGecko](https://www.coingecko.com/en/coins/stellar) ([`src/lib/server/market.ts`](src/lib/server/market.ts)). Both are free, need no key and are only read. An answer that is incomplete or absurd is thrown away. The app shows which source the price came from.
- If no source answers, the last good prices stay for up to 30 minutes, then the estimates disappear. Every payment still works.
- Prices are estimates for display. They never change how much is sent or received, with one exception: test-network swaps with Senda's test swap pool are done at this price.

**Swaps on the test network** ([`src/lib/server/desk.ts`](src/lib/server/desk.ts)):

Stellar's test exchange has only a few stray offers, placed by anyone, so its prices are far from the real market (it has paid about 2.4 USDC for 1 XLM while the market price was about 0.12). On the test network Senda therefore swaps XLM and USDC itself, at the live market price above, from the wallet that also runs the test-money faucet. This is the "Senda test swap pool".

- One transaction, two payments: you pay the pool, the pool pays you. Both happen or neither does. You get exactly the amount on the review screen, and Senda takes no fee.
- You sign in your own wallet. The server then adds the pool's signature, and only when all of these are true: it is the test network; the transaction is one the server built and stored, and it is exactly those two payments (read again from the stored bytes); the price is less than 20 minutes old and the pay-out is not above it (2% leeway for a price that moved while you were reading); the swap is inside the daily limits; and the pool keeps its reserve so the faucet still works.
- Limits, changeable in the settings: by default 25 US dollars of swaps per person per day, 150 for everyone per day, and a reserve of 200 USDC and 300 XLM that swaps never touch. The public preview runs with 2 dollars per person and 100 for everyone per day.
- When the pool can't do a swap (limit reached, pool low, no fresh price), the form says why. Pressing "Review swap" then opens a short pop-up first: the person can change the amount, or carry on with the test exchange at its own price, shown with the same price comparison as before.
- The pool never runs on mainnet. There, swaps use Stellar's built-in exchange with a 1% price guard.

### Trustless Work (milestone escrow)

[Trustless Work](https://www.trustlesswork.com) is escrow-as-a-service on Stellar. Senda uses its multi-release escrow for milestone jobs, next to Senda's own `job_escrow` for single-payment jobs.

| Step | Who signs | What happens |
|---|---|---|
| Create the escrow | Client | A new escrow contract is deployed for the job. No money moves. |
| Lock the payment | Client | The total of all milestones moves from the client's wallet into the escrow. |
| Mark as delivered | Freelancer | Records a note or link for one milestone. |
| Approve and pay | Client | Pays one milestone to the freelancer, minus the fee. |
| Dispute | Client or freelancer | Freezes one milestone. The others carry on. |
| Settle dispute | Senda's mediator wallet | Splits the frozen milestone between the two sides. |

Roles on each escrow:

| Trustless Work role | Who holds it |
|---|---|
| Approver and release signer | The client |
| Service provider and receiver | The freelancer |
| Platform (receives the fee) | Senda's treasury wallet |
| Dispute resolver | Senda's mediator wallet |
| Admin | A separate Senda wallet. Trustless Work requires the admin to hold no other role. |

How it is built ([`src/lib/server/trustless.ts`](src/lib/server/trustless.ts)):

- Trustless Work builds each transaction and returns it unsigned. It never signs for anyone, and neither does Senda.
- **Senda checks every one of those transactions before showing it for signing.** It must come from the person's own wallet, be a single contract call with a normal fee, and target this job's escrow. The signature may authorize no token movement at all, with one exception: locking the payment must be exactly one transfer in the job's own currency (USDC or XLM), of the agreed total, from the client's wallet into this job's escrow. Anything else is refused and never reaches the wallet. This guard has its own tests in [`tests/unit/trustless-guard.test.ts`](tests/unit/trustless-guard.test.ts).
- The person then signs through the same review screen as every other Senda payment, and the result is confirmed on Stellar itself before the app shows it as done.
- The escrow is read back and compared with the job. If the people, the amounts or the milestones differ from what was agreed, Senda refuses to use it.
- "Held in escrow now" on the job page is read from Stellar itself, by asking the XLM or USDC token contract what the escrow holds, so it is right as soon as a lock or a payout confirms.
- The API key is a server secret. It is never sent to the browser.

Things to know:

- Milestone jobs are paid in USDC or XLM, chosen when the job is posted. Funding is only accepted in the job's own currency.
- Senda holds the admin and dispute resolver roles. Neither can approve a milestone, release money or receive it. The admin can change an escrow's settings, so it should become a multi-signature wallet before real money.
- A milestone job has no automatic refund at the deadline. If nothing is delivered, the client opens a dispute and the mediator settles it.
- This runs on Trustless Work's v2 API, which is on Stellar testnet.
- Live check: `pnpm test:live` runs a whole milestone job on testnet (create, lock, deliver, approve and pay, dispute) once a Trustless Work API key is set. See [`docs/ENV_SETUP.md`](docs/ENV_SETUP.md).

## Wallets

All on Stellar testnet. Click an address to see its full history.

| Wallet | Address | What it does |
|---|---|---|
| Deployer | [`GCWPFDF44ISIKDKC6I4KCV6LP3BHHG55JWGEZJE4NTI4O6Q4ZPGF66SX`](https://stellar.expert/explorer/testnet/account/GCWPFDF44ISIKDKC6I4KCV6LP3BHHG55JWGEZJE4NTI4O6Q4ZPGF66SX) | Admin of every contract; guardian and mediator of the job escrow. Deployed the first contracts (October and November 2026). |
| Second deployer | [`GBTGV3H43OUNAL7UKRX3Q2NMHB3MCXUGDI6SOSCKQB7M5OAQRKWFLKMI`](https://stellar.expert/explorer/testnet/account/GBTGV3H43OUNAL7UKRX3Q2NMHB3MCXUGDI6SOSCKQB7M5OAQRKWFLKMI) | The wallet used to deploy the contracts of the weekly deliverables, so the explorer shows it as their creator: Week 1 ([#2](https://github.com/MikenISATU/Senda/pull/2), [#5](https://github.com/MikenISATU/Senda/pull/5)) and Week 2 ([#6](https://github.com/MikenISATU/Senda/pull/6)). It has no role in the contracts it deploys: each is created with the Deployer wallet as its admin. |
| Treasury | [`GAJFQEBCRMK6REOVYEJRJKFFX3E5AONAO4M5HPL3SVPVQ7HLG5FYYNCO`](https://stellar.expert/explorer/testnet/account/GAJFQEBCRMK6REOVYEJRJKFFX3E5AONAO4M5HPL3SVPVQ7HLG5FYYNCO) | Receives 80% of every fee. Also hands out free test money to new users and pays out test-network swaps (the test swap pool). |
| Community | [`GAASQI4VUVKFQTV3Y2T7FX6LSRL4OXKKDLWKALJXPRUTTXVPFB2XLRF5`](https://stellar.expert/explorer/testnet/account/GAASQI4VUVKFQTV3Y2T7FX6LSRL4OXKKDLWKALJXPRUTTXVPFB2XLRF5) | Receives 20% of every fee. |

Private keys are never stored in this repository.

## Deployment record

Every transaction below is public. Open one at `https://stellar.expert/explorer/testnet/tx/<hash>`.

**Contracts**

| Date | What | Transaction |
|---|---|---|
| 2026-10-24 | `job_escrow` code uploaded | `aa59a83c4555f1ae33437aa039fa7197510940293a5c2625419d47985eb00559` |
| 2026-10-24 | `job_escrow` deployed | `47070ae49c87b73b00c2c7d551a97e01e0a1f8e581cf47874565b8379246bb18` |
| 2026-10-24 | `usdc_earn_vault` code uploaded | `571a358c05f25cf634514492c4d53d6666e29707dc207518150c1be7178e7e14` |
| 2026-10-24 | `usdc_earn_vault` deployed | `f3b3074784502955a79a9e703a7624f8ab9441f977b81b44f6abc74c5bbd2bcd` |
| 2026-11-14 | `fee_splitter` code uploaded | `2788c098801f0d4f1ed73bef36890d92da9292cb860750510c3d15230934f21d` |
| 2026-11-14 | `fee_splitter` deployed (treasury 80%, community 20%) | `175a90c69a595f9658802f73439d5022a862f0d95f5abd3275f1f55cc6aa2d16` |
| 2026-11-14 | `job_escrow` fees pointed at `fee_splitter` | `4fabc0b53358061033d8288f139f4b8a00162d186242fd16f0f3045f7ff247a0` |
| 2026-12-22 | `creator_pay` code uploaded | `1d7580c165baa6a3367db22adf21dd7ee5e7d42494a9002066a0717c6edcc5d8` |
| 2026-12-22 | `creator_pay` deployed (fees through `fee_splitter`) | `aa5c5de00b0bcb2668fda547d7f385041f78b150dfc10c2403896b9f20b2563d` |
| 2026-12-22 | First `handle_registry` code uploaded (replaced on 2026-12-25) | `3864ff7f818b3355bb45cd34826d7173db52f19818b56193b8b083570bed6860` |
| 2026-12-22 | First `handle_registry` deployed (replaced on 2026-12-25) | `bb1bb79cedb957e0fdc0e10d4221de82152948f009ad89f0ecddfff303440c3c` |
| 2026-12-25 | `handle_registry` code uploaded (`update` renames a handle) | `e52908f44e67f803638f2cce58a00263524b00dd5d0186740874e1def7ad652d` |
| 2026-12-25 | `handle_registry` deployed | `1bbd07de5d3f2f4ed8b2a0009d1ac95490a2acefa15e34fbdafd513682d5851a` |
| 2026-12-28 | `job_escrow` with milestone jobs: code uploaded | `7f83bd42081c609ebadf55ee5bbe991d5f5d29014f850bf5c48caad5f60cfc84` |
| 2026-12-28 | `job_escrow` with milestone jobs: deployed (same roles, fee, review period and tokens as the escrow in use) | `a756c1d80311014d1d9559e4bd4d78b8deec85d1340610788a7d450de41093c1` |

**Wallet setup**

| Date | What | Transaction |
|---|---|---|
| 2026-10-25 | Treasury wallet created and funded | `a60f69f92a20fd7a776be9743ea6909102e99ddfaf54a30eb533c999ce757d7a` |
| 2026-10-25 | Treasury topped up with test USDC | `6ce70a49c26c6122100198af2c67b3367f5cd54f922ae007f7dbf936a4079d4c` |
| 2026-10-25 | Community wallet created and funded | `de2d8e004809ecde6a1c916898bbce7c2c41376b31e269d555b17f07996dd6c0` |

**Live checks on testnet**

| What was tested | Result | Transaction |
|---|---|---|
| Job: lock 10 XLM | Locked in the escrow | `6510c740c9bac3a22ddbf8221aae8f29056705d7d1f6dc4fbe0375547c9b4058` |
| Job: freelancer submits proof | Recorded | `7ef50de06e0653f0a7200652441bef1086f9d737ec8f18fb09e5e658753bb668` |
| Job: client approves | Freelancer got 9.75, fee 0.25 | `17978e26e5cbc4a3e9e5c0cf30cde68f20b90b801d5571d41335d6b9eb6d6cd2` |
| Tip of 10 XLM through `fee_splitter` | Creator 9.75, treasury 0.20, community 0.05 | `cf5339896d6eeff49eb3b670fc38dace39b2446964fe1e0ae6b4250688ff79d5` |
| Send of 0.10 USDC through `fee_splitter` | Recipient 0.0995, treasury 0.0004, community 0.0001 | `06594311f06459b07cd53292ee06c429530565fb506c073bb723f49bfbc43327` |
| `distribute` of 1 XLM, called by an unrelated wallet | Treasury 0.80, community 0.20 | `6d049b23d01647c2d660e5552604b1da5decc4c7e4335eaf6b211684582d52c9` |
| `creator_pay`: a 10 XLM post listed, shared 50 / 30 / 20 | Listed | `0c6d73be98097aa5d8d52d07a656288bdc99b18dc8228df09a2a38cbd729e142` |
| `creator_pay`: split purchase of that post | Co-creators 4.875, 2.925 and 1.95; treasury 0.20, community 0.05; buyer has access | `033cadb8bf9971757134d701434422a41e3bd28cc1123ef5f7312ec1d7aabeba` |
| `creator_pay`: purchase of a post shared between 5 people (the most allowed) | Paid in one transaction | `d0deeb49e343b546132f9f9a6db56e8f149ed45be981bfcc9b1514f06432c968` |
| `handle_registry`: claim of the handle `senda_week1` | Resolves to its owner; a second claim is refused | `c75b468900caa9528dbbb56c5e7695f44e4d992aa2492b2425b1a4e869e77d36` |
| `handle_registry`: `update` renames a handle | The new name pays its owner; the old name cannot be claimed; a second rename straight away is refused | `e807df9b744698be3a88961fed8a4af3800bcbb7988385965bc9857cf5533310` |
| `handle_registry`: `transfer`, signed by both accounts | The handle pays its new owner; the 7-day wait moved with it | `3ed0ca280d3ed73c128d5dc52d72602a8c5fa61d0903848f398481dc4526a33b` |
| `handle_registry`: `release` | Resolves to nobody; claiming it again is refused | `640f978a114311190ca61bc4612554d612029e13b189e8e8f84196fc29854462` |
| First `handle_registry` (replaced): claim of the handle `senda_demo` | Resolved to its owner; a second claim was refused | `18b4455f65717de06676a8c119a9c3fd9c0e5030db7dc2cee8b8ca9d8066143a` |
| Milestone job: opened with three milestones of 10, 20 and 30 XLM | Recorded; no money moved | `3ad2afd892e266fd3fabc0b2b32ad3890b5ce06c7836c4e687d10eb916d77944` |
| Milestone 1: funded with 10 XLM | Locked; funding it twice is refused | `735a788c48b0da0dd286b9810f06d4a7785daaf7bc06cd8a4d25a0d4360b32e2` |
| Milestone 1: freelancer submits proof | Recorded | `af6fe295614d15cf35b6cd13d70a8cd0f020ef97ee18d052ad373f89f1e35a09` |
| Milestone 1: client approves | Freelancer got 9.75, fee 0.25 | `88d924d3b27b1447ffea2334b837d747d16179ccf8c3e590c386156d01bc0c2c` |
| Milestone 2: funded with 20 XLM | Locked | `e57adb8bb4fd6d63b1e8fb8bdd7d8fb95e449e579f244b3f126669cb60661aa5` |
| Milestone 2: freelancer submits proof | Recorded | `c688b7044bac8dea149cbc11ec602b7b7c19ec8085bf584a158622ae4491a7fe` |
| Milestone 2: client approves | Freelancer got 19.50, fee 0.50 | `5740457b5f9f8cc8b505545f96449f56a93554013987e3dc72164dcccc158c0e` |
| Milestone 3: funded with 30 XLM | Locked | `198a1ac00b8c177ea630e7e819d41c5253a4ceb10ac67e6fea93a39570ec5440` |
| Milestone 3: freelancer submits proof | Recorded | `e02e3d06afadce78680ee113fdc82a895f36e5c13479a31fdb83cb4a11237e84` |
| Milestone 3: client opens a dispute | Held for the mediator; approving it or giving it up is refused; milestones 1 and 2 stay paid | `1280a01806a9655c432f578430326aacedd39400ea5d79aee6dccda831ca8fa4` |

The machine-readable records, including code hashes, are in [`ops/deployer/manifests/`](ops/deployer/manifests/).

## Run it yourself

You need Node 22, pnpm, a Supabase project and a Privy app. The step-by-step guide is [`START_HERE.md`](START_HERE.md).

```bash
pnpm install
cp .env.example .env.local     # then fill in Supabase and Privy keys
pnpm dev                       # http://localhost:3000
```

In Supabase, run `supabase/RUN_THIS_IN_SUPABASE.sql` once in the SQL Editor. The contract addresses above are already in `.env.example`.

`RUN_THIS_IN_SUPABASE.sql` is every file in [`supabase/migrations/`](supabase/migrations/) joined in order, for a new database. A database set up earlier only needs the newer files from that folder, run in number order.

The app runs with only the Supabase and Privy keys. Each setting below adds one feature:

| Setting | Adds | Without it |
|---|---|---|
| `SUPABASE_JWT_SECRET` | Live updates: chat messages, typing dots, the "seen" checks and the bell | The app checks for news every few seconds, and typing is not shown |
| `FAUCET_TREASURY_SECRET` | Swaps at the market price on testnet | Swaps use the test exchange |
| `TRUSTLESS_WORK_API_KEY` (free) | Milestone jobs | Jobs work as before, without milestones |
| `NEXT_PUBLIC_GOOGLE_SIGN_IN_ENABLED=true` | "Continue with Google" on the sign-in page (Google must be switched on in Privy first) | Sign-in is by email code only |

Reflector prices need no setup on testnet.

Checks:

```bash
pnpm typecheck && pnpm test    # app and database tests
pnpm contracts:test            # contract tests (needs Rust)
pnpm test:live                 # real transactions on testnet (free test money)
pnpm test:e2e                  # browser tests
```

More detail: [`docs/ENV_SETUP.md`](docs/ENV_SETUP.md) for every setting, [`docs/SECURITY.md`](docs/SECURITY.md) for the security model, [`ops/deployer/README.md`](ops/deployer/README.md) for deploying contracts.

## Project layout

```
src/app          pages and API routes
src/lib/server   sign-in checks, payments, fees, job escrow, faucet (server only)
                 oracle.ts reads Reflector prices (market.ts holds the back-up sources),
                 desk.ts runs the test swap pool, trustless.ts runs milestone escrows
src/lib          shared rules with no network calls: prices, reactions, chat (seen and typing)
src/lib/stellar  amounts, network settings, transaction building
src/content/blog articles as plain files (no CMS): one file per article plus index.ts, the list.
                 The newest one is the "Latest from Senda" feature on the homepage and gets
                 its own page at /blog/<slug>. Steps to add one are at the top of index.ts.
                 Hidden for now: SHOW_ARTICLES in index.ts turns the section, the pages and
                 the site map lines on or off in one place
public/blog      each article's cover (cover.png 1200 x 630 for link previews, cover.webp for the page)
public/video     the Senda film for the homepage. It is only downloaded when a visitor presses play
public/partners  optional: drop an official partner logo here as <name>.svg (privy, reflector,
                 trustless-work, web3-iloilo ...) and the landing page shows it instead of the name
supabase/        database tables, functions and access rules
contracts/       fee_splitter, job_escrow, creator_pay, handle_registry, usdc_earn_vault
ops/deployer/    deploy and verify scripts, deployment records
tests/, e2e/     app, database and browser tests
```

Built with Next.js, Supabase, Privy, Stellar, Reflector and Trustless Work. Hosted on Vercel.

## Week 1 deliverable

`creator_pay` and `handle_registry`: contracts, tests and testnet deployment.

| Expected output | Status | Proof |
|---|---|---|
| `creator_pay` contract: `list_post` with co-creator splits, `purchase`, `has_access`, fees through `fee_splitter` | ✅ Done | [`contracts/creator_pay`](contracts/creator_pay/src/lib.rs) |
| `handle_registry` contract: `claim`, `resolve`, `transfer`, owner-only `update` (renames a handle) | ✅ Done | [`contracts/handle_registry`](contracts/handle_registry/src/lib.rs) |
| Both contracts deployed on testnet, with contract ids in the README | ✅ Done | `creator_pay` [`CASKRMVBZUHLWUL5M54IITDIXFIJSWP66H2E7CHGCATFQO7DQK4FLI7C`](https://stellar.expert/explorer/testnet/contract/CASKRMVBZUHLWUL5M54IITDIXFIJSWP66H2E7CHGCATFQO7DQK4FLI7C)<br/>`handle_registry` [`CBRUZ6QCDXWA55MCDOPP732SQKYKFZX364T4FPIVAGLITT52OMRFHR5P`](https://stellar.expert/explorer/testnet/contract/CBRUZ6QCDXWA55MCDOPP732SQKYKFZX364T4FPIVAGLITT52OMRFHR5P) |
| Tests passing in CI | ✅ Done | [Contracts workflow on GitHub Actions](https://github.com/MikenISATU/Senda/actions/workflows/contracts.yml): 80 contract tests, 35 of them for these two contracts, and a check that the code here is the code on testnet |
| Testnet transaction for a split purchase | ✅ Done | [`033cadb8bf9971757134d701434422a41e3bd28cc1123ef5f7312ec1d7aabeba`](https://stellar.expert/explorer/testnet/tx/033cadb8bf9971757134d701434422a41e3bd28cc1123ef5f7312ec1d7aabeba): a 10 XLM post shared 50 / 30 / 20 |
| Testnet transaction for a handle claim | ✅ Done | [`c75b468900caa9528dbbb56c5e7695f44e4d992aa2492b2425b1a4e869e77d36`](https://stellar.expert/explorer/testnet/tx/c75b468900caa9528dbbb56c5e7695f44e4d992aa2492b2425b1a4e869e77d36): the handle `senda_week1` |

Also on testnet for `handle_registry`: a rename with `update` ([`e807df9b...`](https://stellar.expert/explorer/testnet/tx/e807df9b744698be3a88961fed8a4af3800bcbb7988385965bc9857cf5533310)), a `transfer` signed by both accounts ([`3ed0ca28...`](https://stellar.expert/explorer/testnet/tx/3ed0ca280d3ed73c128d5dc52d72602a8c5fa61d0903848f398481dc4526a33b)) and a `release` ([`640f978a...`](https://stellar.expert/explorer/testnet/tx/640f978a114311190ca61bc4612554d612029e13b189e8e8f84196fc29854462)).

The registry was redeployed on 2026-12-25 so that `update` renames a handle. The first registry, its claim transaction and the Week 1 branch as first submitted are kept in the deployment record above and on the [`week-1`](https://github.com/MikenISATU/Senda/tree/week-1) branch; the change itself is on [`week-1-v2`](https://github.com/MikenISATU/Senda/tree/week-1-v2).

### Week 1 dev note

The team keeps an internal test page for the two contracts while the app integration (planned for Weeks 3 and 4) is being built. It calls both contracts with a signed-in person's own wallet, through the same prepare, review, sign and submit steps as every payment: claim a handle, use `update`, hand it to another person (`transfer`, which both people sign) or give it up (`release`); list a post whose price is shared between people; and buy it from a second account. A switch on the page chooses the handle registry: the one in use, where `update` renames a handle, or the first one, where `update` points a handle at another wallet. A handle claimed on one does not exist on the other. It is for the team's own testing, is off unless `WEEK1_TEST_ENABLED=true`, only runs on testnet, and can be removed at any time without touching the contracts. `pnpm test:live` runs the same server code against the deployed contracts with fresh test wallets (`tests/live/week1.live.test.ts`).

Not part of Week 1: the app does not use these two contracts yet. Details are under [Smart contracts](#smart-contracts) and [Deployment record](#deployment-record).

## Week 2 deliverable

Milestone jobs in `job_escrow`: contract, tests and testnet deployment.

| Expected output | Status | Proof |
|---|---|---|
| Milestone jobs in `job_escrow`: per-milestone funding, proof, approval, review timeout and deadline refund, with partial-release accounting | ✅ Done | [`contracts/job_escrow/src/milestones.rs`](contracts/job_escrow/src/milestones.rs) |
| Contract tests, including single-payment jobs behaving exactly as in the current version | ✅ Done | [`test_milestones.rs`](contracts/job_escrow/src/test_milestones.rs): 24 tests for milestone jobs. [`test.rs`](contracts/job_escrow/src/test.rs): the 23 single-payment tests, not changed by this work |
| Milestone escrow contract deployed on testnet | ✅ Done | [`CDMFQO557F366QGJB32FOAEBSGDLL3GGQVOMMF4QNCR6G3GNM5MC3SRN`](https://stellar.expert/explorer/testnet/contract/CDMFQO557F366QGJB32FOAEBSGDLL3GGQVOMMF4QNCR6G3GNM5MC3SRN) |
| Tests passing in CI | ✅ Done | [Contracts workflow on GitHub Actions](https://github.com/MikenISATU/Senda/actions/workflows/contracts.yml): 104 contract tests, 47 of them for `job_escrow`, and a check that the code here is the code on testnet |
| Testnet transactions for a three-milestone job: two released, one disputed | ✅ Done | Job [`bfadd636...`](https://stellar.expert/explorer/testnet/tx/3ad2afd892e266fd3fabc0b2b32ad3890b5ce06c7836c4e687d10eb916d77944), 10 + 20 + 30 XLM.<br/>Milestone 1 released: [`88d924d3b27b1447ffea2334b837d747d16179ccf8c3e590c386156d01bc0c2c`](https://stellar.expert/explorer/testnet/tx/88d924d3b27b1447ffea2334b837d747d16179ccf8c3e590c386156d01bc0c2c)<br/>Milestone 2 released: [`5740457b5f9f8cc8b505545f96449f56a93554013987e3dc72164dcccc158c0e`](https://stellar.expert/explorer/testnet/tx/5740457b5f9f8cc8b505545f96449f56a93554013987e3dc72164dcccc158c0e)<br/>Milestone 3 disputed: [`1280a01806a9655c432f578430326aacedd39400ea5d79aee6dccda831ca8fa4`](https://stellar.expert/explorer/testnet/tx/1280a01806a9655c432f578430326aacedd39400ea5d79aee6dccda831ca8fa4) |

What the job's own record on testnet says after those transactions: 60 XLM paid in, 29.25 paid to the freelancer, 0.75 in fees, 0 returned to the client, 30 still held for the disputed milestone. All ten transactions of the job (open, three fundings, three proofs, two approvals, one dispute) are in the [deployment record](#deployment-record).

How "exactly as in the current version" was checked: the single-payment functions and their tests are untouched, milestone jobs live in their own file with their own record and their own job id, and each single-payment test leaves the same ledger state on the old code and the new code, byte for byte (22 of 22 tests with fixed inputs; the 23rd uses random inputs).

The disputed milestone is left with the mediator on purpose: that is the state the deliverable asks for. The mediator is the project's deployer wallet. If it did not act for 30 days, anyone could settle the milestone, and because proof was waiting, that would pay the freelancer.

Not part of Week 2: the app does not use this contract yet. Milestone jobs in the app run on Trustless Work today, and single-payment jobs on the earlier escrow. Details are under [Smart contracts](#smart-contracts) and [Deployment record](#deployment-record).

## Status and roadmap

| Stage | What |
|---|---|
| Done | Wallet, feed, chat, tips, paid posts, job payments, fee contract |
| Done | Market prices from Reflector, milestone jobs on Trustless Work |
| Done | Pay from a chat, a plainer confirm screen, shorter amounts |
| Done | Full wallet activity, milestone jobs in XLM or USDC, sturdier sign-up and job offers |
| Done | Reactions on posts and chats, a live notification count, live prices with back-up sources, new landing page and sign-up steps |
| Done | Homepage: an animated About picture, the Senda film, and "Latest from Senda" with its own article pages (the articles are switched off for now) |
| Done | Test-network swaps at the live market price with daily limits, typing dots and "seen" checks in chat, held job money read from Stellar |
| Done | Contracts for paid posts shared between co-creators and for usernames on Stellar, deployed on testnet (not used by the app yet); contract tests run on every push |
| Done | Milestone jobs in Senda's own escrow contract: each milestone funded, approved, refunded or disputed on its own, deployed on testnet (not used by the app yet) |
| **Now** | **Testnet preview with free test money** |
| Next | Independent security and legal review, then real payments step by step |
| Later | Mobile app |
| Later | Bidding on Premium posts |
| Later | Savings with a yearly rate (APR), after the safety review |

Not ready for real money yet: the contracts have not had an independent audit, and the contract admin is a single key that should become a multi-signature wallet first. See the "Known gaps" list in [`docs/SECURITY.md`](docs/SECURITY.md).

## Team

- **Miles Kenneth Napilan**, Founder and Developer
- **Alicia Amor Cerrudo**, Co-founder and Quality Analyst
- **RyanChris Ariego**, UX Project Manager

Part of the Web3 Iloilo community.

## Contact

- X: [@SendaStellar](https://x.com/SendaStellar)
- Facebook: [Senda on Facebook](https://www.facebook.com/profile.php?id=61597476959497)
- Email: [sendastellar@gmail.com](mailto:sendastellar@gmail.com)
