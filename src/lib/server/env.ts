import "server-only";
import { z } from "zod";

/**
 * Server-only configuration. Never import this from a client component:
 * the `server-only` import makes the build fail if you do.
 */
const optional = z.string().trim().optional().transform((v) => (v ? v : undefined));
const bool = (d: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? d : v === "true"));
const num = (d: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? d : Number(v)))
    .pipe(z.number().finite().nonnegative());

const schema = z.object({
  NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
  STELLAR_NETWORK: z.enum(["testnet", "mainnet"]).default("testnet"),
  STELLAR_RPC_URL: optional,
  STELLAR_HORIZON_URL: optional,
  STELLAR_NETWORK_PASSPHRASE: optional,
  STELLAR_USDC_ISSUER: optional,
  STELLAR_USDC_ASSET_CONTRACT_ID: optional,
  STELLAR_XLM_ASSET_CONTRACT_ID: optional,

  NEXT_PUBLIC_SUPABASE_URL: optional,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: optional,
  SUPABASE_SERVICE_ROLE_KEY: optional,
  SUPABASE_JWT_SECRET: optional,

  NEXT_PUBLIC_PRIVY_APP_ID: optional,
  PRIVY_APP_SECRET: optional,
  PRIVY_AUTH_VERIFICATION_CONFIG: optional,

  SOROBAN_JOB_ESCROW_CONTRACT_ID: optional,
  SOROBAN_FEE_SPLITTER_CONTRACT_ID: optional,
  // Week 1 contracts. Used only by the Week 1 test page, which is off unless WEEK1_TEST_ENABLED=true.
  SOROBAN_HANDLE_REGISTRY_CONTRACT_ID: optional,
  // The first handle registry, kept for the test page's "Registry 1" choice. There, `update` re-points a handle.
  SOROBAN_HANDLE_REGISTRY_V1_CONTRACT_ID: optional,
  SOROBAN_CREATOR_PAY_CONTRACT_ID: optional,
  WEEK1_TEST_ENABLED: bool(false),
  SOROBAN_USDC_EARN_VAULT_CONTRACT_ID: optional,
  SOROBAN_YIELD_STRATEGY_CONTRACT_ID: optional,
  EARN_ASSET_CONTRACT_ID: optional,
  TREASURY_PUBLIC_ADDRESS: optional,

  // Reflector price oracle. Blank on testnet uses Reflector's public testnet feeds.
  REFLECTOR_CRYPTO_ORACLE_CONTRACT_ID: optional,
  REFLECTOR_FX_ORACLE_CONTRACT_ID: optional,

  // Trustless Work escrow API, used for milestone jobs. The key is a secret.
  TRUSTLESS_WORK_API_URL: optional,
  TRUSTLESS_WORK_API_KEY: optional,
  TRUSTLESS_WORK_PLATFORM_ADDRESS: optional,
  TRUSTLESS_WORK_DISPUTE_RESOLVER_ADDRESS: optional,
  TRUSTLESS_WORK_ADMIN_ADDRESS: optional,

  USDC_AUTO_EARN_ENABLED: bool(false),
  EARN_VAULT_AUDITED: bool(false),
  USDC_TARGET_APR_DISPLAY: num(0.05),

  FAUCET_ENABLED: bool(true),
  FAUCET_TREASURY_SECRET: optional,
  FAUCET_XLM_NEW_USER_AMOUNT: num(0),
  FAUCET_USDC_NEW_USER_AMOUNT: num(2),
  FAUCET_XLM_CLAIM_AMOUNT: num(20),
  FAUCET_USDC_CLAIM_AMOUNT: num(2),
  FAUCET_CLAIM_COOLDOWN_HOURS: num(24),
  FAUCET_DAILY_TREASURY_CAP: num(500),
  FAUCET_MAX_CLAIMS_PER_IP_PER_DAY: num(3),
  // Daily automatic refill of the faucet wallet on the test network (see lib/server/refill.ts).
  FAUCET_REFILL_ENABLED: bool(true),
  FAUCET_REFILL_BELOW_USDC: num(2000),
  FAUCET_REFILL_DAILY_USDC: num(10000),
  FAUCET_REFILL_BELOW_XLM: num(1000),

  // Test-network swaps at the live market price, paid from the faucet wallet (see lib/server/desk.ts).
  SWAP_DESK_ENABLED: bool(true),
  SWAP_DESK_USER_DAILY_USD: num(25),
  SWAP_DESK_DAILY_USD: num(150),
  SWAP_DESK_RESERVE_USDC: num(200),
  SWAP_DESK_RESERVE_XLM: num(300),

  CRON_SECRET: optional,
  IP_HASH_SALT: optional,
});

export type ServerEnv = z.infer<typeof schema>;

let cached: ServerEnv | null = null;
export function env(): ServerEnv {
  if (!cached) cached = schema.parse(process.env);
  return cached;
}

export class ConfigError extends Error {
  constructor(public missing: string[]) {
    super(`Missing configuration: ${missing.join(", ")}. See docs/ENV_SETUP.md.`);
  }
}

/** Throws a ConfigError (rendered as a 503 with setup guidance) if any key is unset. */
export function requireEnv<K extends keyof ServerEnv>(...keys: K[]): { [P in K]: NonNullable<ServerEnv[P]> } {
  const e = env();
  const missing = keys.filter((k) => e[k] === undefined || e[k] === "");
  if (missing.length) throw new ConfigError(missing as string[]);
  return e as { [P in K]: NonNullable<ServerEnv[P]> };
}
