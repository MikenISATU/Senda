# Environment setup

## Create `.env.local`

1. In VS Code's file explorer, right-click `.env.example` and choose **Copy**, then **Paste**. Rename the copy to `.env.local` (exactly that name, in the project root next to `package.json`).
   PowerShell alternative: `Copy-Item .env.example .env.local`
2. Fill in values using the table below. Leave optional values blank until you reach that step in START_HERE.md.
3. Run `pnpm check:env`. It lists what is missing and warns about secrets in the wrong place (it never prints values).
4. Restart `pnpm dev` after every change. Next.js reads env files only at startup.

`.env.local` is ignored by Git. Never commit it, paste it in chat, or put it in screenshots.

**Public vs secret.** Anything starting with `NEXT_PUBLIC_` is compiled into the browser bundle and anyone can read it. Only public identifiers go there. Every secret below is server-only. After `pnpm build`, run `pnpm check:secrets` to scan the browser bundle for leaked keys.

## Variables

| Variable | Where to get it | Public / Secret | Paste into | How to verify |
|---|---|---|---|---|
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` locally; your Vercel URL in production | Public | `.env.local`, Vercel | Site loads at that URL |
| `NEXT_PUBLIC_SITE_URL` | Optional. Leave unset to use `https://www.sendastellar.online` | Public | Vercel | Page source shows that address in the canonical and share tags |
| `NEXT_PUBLIC_BRAND_NAME` | Keep `Senda` | Public | `.env.local` | n/a |
| `NEXT_PUBLIC_STELLAR_NETWORK` / `STELLAR_NETWORK` | `testnet` | Public / Server | `.env.local`, Vercel | `/api/health` shows `"network":"testnet"` |
| `STELLAR_RPC_URL` | Blank on testnet (defaults to `https://soroban-testnet.stellar.org`). Mainnet: a provider from developers.stellar.org/docs/data/apis/rpc/providers | Server | `.env.local` | `/api/health` check `sorobanRpc: ok` |
| `STELLAR_HORIZON_URL` | Blank on testnet (defaults to `https://horizon-testnet.stellar.org`) | Server | `.env.local` | `/api/health` check `horizon: ok` |
| `STELLAR_NETWORK_PASSPHRASE` | Blank on testnet. The app refuses a passphrase that doesn't match the network | Server | `.env.local` | `/api/health` check `network: ok` |
| `STELLAR_USDC_ISSUER` | Prefilled: Circle's testnet issuer `GBBD47IF...LFLA5` (from Circle's faucet). **Mainnet has a different issuer**: copy it from Circle's official docs at mainnet time | Server | `.env.local` | Wallet page "Enable USDC" shows the same issuer |
| `STELLAR_USDC_ASSET_CONTRACT_ID` | Prefilled. Derived from the issuer; the app checks they match | Server | `.env.local` | App errors clearly if it doesn't match |
| `STELLAR_XLM_ASSET_CONTRACT_ID` | Prefilled (native XLM contract on testnet) | Server | `.env.local` | Same |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase dashboard > your project > **Project Settings > API** (or **Connect**) > Project URL | Public | `.env.local`, Vercel | `/api/health` check `supabase: ok` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Same page: **anon public** key (newer projects call it **publishable** key, `sb_publishable_...`) | Public (RLS protects data) | `.env.local`, Vercel | Same |
| `SUPABASE_SERVICE_ROLE_KEY` | Same page: **service_role** key (newer projects: **secret** key, `sb_secret_...`) | **Secret** | `.env.local`, Vercel (Sensitive) | Same |
| `SUPABASE_JWT_SECRET` | **Project Settings > JWT Keys > Legacy JWT secret** (reveal and copy) | **Secret** | `.env.local`, Vercel | Messages, chat reactions and the number on the notification bell update instantly instead of every few seconds; `/api/health` shows `supabaseRealtimeJwt: true` |
| `NEXT_PUBLIC_PRIVY_APP_ID` | dashboard.privy.io > your app > **Configuration > App settings > Basics** > App ID | Public | `.env.local`, Vercel | Login page shows "Continue with email" instead of "Almost there" |
| `NEXT_PUBLIC_PRIVY_CLIENT_ID` | Optional. Same area > **Clients** (only if you created an app client) | Public | `.env.local` | n/a |
| `PRIVY_APP_SECRET` | Same Basics page > App secret (shown once when created; create a new one if lost) | **Secret** | `.env.local`, Vercel (Sensitive) | Sign-in completes and creates your profile |
| `SOROBAN_JOB_ESCROW_CONTRACT_ID` | Printed by `pnpm contracts:deploy:testnet`; also in `ops/deployer/manifests/testnet-*.json` | Server | `.env.local`, Vercel | `/api/health` check `escrowContract: ok`; Jobs page no longer warns |
| `SOROBAN_USDC_EARN_VAULT_CONTRACT_ID` | Printed by `pnpm contracts:deploy:testnet` (Earn vault). Blank = users supply to Blend directly | Server | `.env.local`, Vercel | Earn page says deposits go through the Senda Earn vault |
| `EARN_VAULT_AUDITED` | `false`. Only `true` after an independent audit; required to use the vault on mainnet | Server | `.env.local` | n/a |
| `SOROBAN_YIELD_STRATEGY_CONTRACT_ID` | A Blend v2 pool contract id (testnet example in START_HERE section 9b). Leave blank to keep Earn off | Server | `.env.local` | Earn page shows pool utilization |
| `EARN_ASSET_CONTRACT_ID` | The asset that pool lends. Blank = Circle USDC | Server | `.env.local` | Earn page shows the asset notice |
| `SOROBAN_FEE_SPLITTER_CONTRACT_ID` | Prefilled with the testnet contract `CAYT5I...PG3J`. It pays recipients and splits fees (treasury 80%, community 20%); fee rates live in the contract. Blank = payments work with no Senda fee. Redeploy: START_HERE section 9 | Public id, server env | `.env.local`, Vercel | `/api/health` shows `feeContract: ok`; a tip review shows a "Senda fee" line |
| `REFLECTOR_CRYPTO_ORACLE_CONTRACT_ID` / `REFLECTOR_FX_ORACLE_CONTRACT_ID` | Blank on testnet (uses Reflector's public testnet feeds). Mainnet: the Reflector addresses on developers.stellar.org/docs/data/oracles/oracle-providers | Public ids, server env | `.env.local`, Vercel | `/api/health` shows `priceOracle: ok`; the wallet shows a value under each balance |
| `TRUSTLESS_WORK_API_KEY` | backoffice.trustlesswork.com > **Connect wallet** (any Stellar wallet such as Freighter, on testnet) > **API Keys** > **Generate API Key**. Copy it straight away, it is shown once | **Secret** | `.env.local`, Vercel (Sensitive) | `/api/health` shows `milestoneEscrow: ok`; Post a job offers "By milestone" |
| `TRUSTLESS_WORK_API_URL` | Blank on testnet (defaults to `https://beta.api.trustlesswork.com`) | Server | `.env.local` | Same |
| `TRUSTLESS_WORK_PLATFORM_ADDRESS` | Blank to use `TREASURY_PUBLIC_ADDRESS`. Receives the fee on each milestone payout; needs USDC turned on | Public address, server env | `.env.local`, Vercel | The fee arrives in that wallet after a milestone is paid |
| `TRUSTLESS_WORK_DISPUTE_RESOLVER_ADDRESS` | Prefilled with the deployer wallet. To settle disputes inside Senda, set it to the Senda wallet address of your mediator account instead (Wallet > Receive) | Public address, server env | `.env.local`, Vercel | That account sees "Settle dispute" on a disputed milestone |
| `TRUSTLESS_WORK_ADMIN_ADDRESS` | Prefilled with the community wallet. Must differ from the two above | Public address, server env | `.env.local`, Vercel | `/api/health` shows `milestoneEscrow: ok` |
| `TREASURY_PUBLIC_ADDRESS` | `stellar keys address senda-faucet` (START_HERE section 8) | Public address, server env | `.env.local`, Vercel | Admin page shows treasury balances |
| `FAUCET_TREASURY_SECRET` | `stellar keys show senda-faucet` (testnet-only key you created for this) | **Secret** | `.env.local`, Vercel (Sensitive) | Wallet > Test funds > claim USDC succeeds with a tx link |
| `USDC_AUTO_EARN_ENABLED` | `false` until you configure a pool and accept the risks | Server | `.env.local` | Earn page explains why it is off |
| `USDC_TARGET_APR_DISPLAY` | `0.05` (illustrative only) | Server | `.env.local` | Earn calculator uses it, labelled as an illustration |
| `FAUCET_ENABLED` | `true` on testnet. Forced off on mainnet by code | Server | `.env.local` | Wallet shows the Test funds panel |
| `FAUCET_*_AMOUNT`, `FAUCET_CLAIM_COOLDOWN_HOURS`, `FAUCET_DAILY_TREASURY_CAP`, `FAUCET_MAX_CLAIMS_PER_IP_PER_DAY` | Your limits. Defaults are in `.env.example` | Server | `.env.local` | Second claim inside the window is refused with the next time |
| `SWAP_DESK_ENABLED` | `true`. Test-network swaps at the live market price, paid from the faucet wallet. Needs `FAUCET_TREASURY_SECRET`. Never runs on mainnet | Server | `.env.local`, Vercel | Wallet > Swap shows "Live market price" and "You get" with an exact amount |
| `SWAP_DESK_USER_DAILY_USD`, `SWAP_DESK_DAILY_USD`, `SWAP_DESK_RESERVE_USDC`, `SWAP_DESK_RESERVE_XLM` | Your limits. Defaults are in `.env.example`: 25 per person a day, 150 for everyone a day, and 200 USDC and 300 XLM kept back for the faucet | Server | `.env.local`, Vercel | A swap over the limit shows the reason and uses the test exchange |
| `CRON_SECRET` | Generate: `node -e "console.log(crypto.randomUUID()+crypto.randomUUID())"` | **Secret** | `.env.local`, Vercel | `curl -H "Authorization: Bearer <secret>" http://localhost:3000/api/cron/reconcile` returns a report |
| `IP_HASH_SALT` | Generate the same way | **Secret** | `.env.local`, Vercel | n/a |
| `CSP_REPORT_ONLY` | `false`. Set `true` temporarily if the browser console shows Content-Security-Policy blocks | Server | `.env.local` | n/a |

## Verify everything at once

With `pnpm dev` running, open **http://localhost:3000/api/health**. In development it runs live checks and prints `ok` or the exact error for: network, Supabase, Horizon, Soroban RPC, the job escrow contract, the fee contract, the Reflector price oracle and the Trustless Work API key. In production the same deep check needs an admin login or `Authorization: Bearer <CRON_SECRET>`.

## Deployer secrets are separate

The contract deployer key never goes in `.env.local`. It lives in the Stellar CLI's identity store (OS keychain with `--secure-store`). See `ops/deployer/README.md`.
