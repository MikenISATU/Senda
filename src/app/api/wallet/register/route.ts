import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser, walletOf } from "@/lib/server/auth";
import { env } from "@/lib/server/env";
import { audit, body, conflict, HttpError, ok, rateLimit, route } from "@/lib/server/http";
import { getPrivyIdentity } from "@/lib/server/privy";
import { db } from "@/lib/server/supabase";
import { chooseWallet, type ListedWallet } from "@/lib/wallet-link";

// The address is optional: without it, the server links the Stellar wallet Privy holds for this user.
const Body = z.object({ address: z.string().regex(/^G[A-Z2-7]{55}$/, "Invalid Stellar address").optional() });

const LOOKUPS = 4;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Links the user's Privy-provisioned Stellar wallet. Ownership is proven by
 * re-fetching the user from Privy's API server-side. The address the browser
 * sends is only a hint: the wallet that gets linked is always one Privy lists
 * for this user, never an address taken on the browser's word.
 *
 * Built to survive a first sign-in: Privy can take a moment to list a wallet it
 * has just created, the browser may call twice, and the browser may not know the
 * address at all. None of those should leave a new user on an error screen.
 *
 *  - Privy lists nothing yet: answer WALLET_PENDING, which the browser retries.
 *  - Privy lists a wallet, but not the one the browser named: link the listed one.
 */
export const POST = route(async (req: NextRequest) => {
  const caller = await requireUser(req);
  await rateLimit(`wallet-register:${caller.profile.id}`, 20, 60);
  const { address: claimed } = await body(req, Body);
  if (caller.wallet && (!claimed || caller.wallet === claimed)) return ok({ address: caller.wallet });
  if (caller.wallet) throw conflict("A different wallet is already linked to this account.");

  let match: ListedWallet | undefined;
  let listedOnly: ListedWallet | undefined;
  for (let attempt = 0; attempt < LOOKUPS && !match; attempt++) {
    if (attempt > 0) await wait(600 * attempt);
    const pick = chooseWallet((await getPrivyIdentity(caller.privyUserId)).stellarWallets, claimed);
    if (pick?.exact) match = pick.wallet;
    else if (pick) {
      listedOnly = pick.wallet;
      // Privy has answered twice with a wallet that is not the one the browser named. Waiting longer will not change that.
      if (attempt >= 1) break;
    }
  }
  if (!match && listedOnly) {
    console.warn("[wallet] the browser named a wallet Privy does not list for this user; linking the one Privy lists");
    match = listedOnly;
  }
  if (!match) throw new HttpError(409, "Your wallet is still being set up. Try again in a moment.", "WALLET_PENDING");

  const { error } = await db().from("linked_wallets").insert({
    profile_id: caller.profile.id, address: match.address, network: env().STELLAR_NETWORK, privy_wallet_id: match.walletId, is_primary: true,
  });
  if (error) {
    if (error.code !== "23505") throw new Error(error.message);
    // Already there. Fine if another request for this same account linked it a moment ago.
    if ((await walletOf(caller.profile.id)) !== match.address) throw conflict("This wallet is already linked to another account.");
    return ok({ address: match.address });
  }
  await audit(caller.profile.id, "wallet.linked", "wallet", match.address);
  return ok({ address: match.address });
});
