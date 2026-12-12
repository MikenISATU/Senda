import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser, walletOf } from "@/lib/server/auth";
import { env } from "@/lib/server/env";
import { audit, body, conflict, forbidden, HttpError, ok, rateLimit, route } from "@/lib/server/http";
import { getPrivyIdentity } from "@/lib/server/privy";
import { db } from "@/lib/server/supabase";

// The address is optional: without it, the server links the Stellar wallet Privy holds for this user.
const Body = z.object({ address: z.string().regex(/^G[A-Z2-7]{55}$/, "Invalid Stellar address").optional() });

const LOOKUPS = 4;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Links the user's Privy-provisioned Stellar wallet. Ownership is proven by
 * re-fetching the user from Privy's API server-side; a client-claimed address
 * that is not one of the user's Privy embedded wallets is rejected.
 *
 * Built to survive a first sign-in: Privy can take a moment to list a wallet it
 * has just created, the browser may call twice, and the browser may not know the
 * address at all. None of those should leave a new user on an error screen.
 */
export const POST = route(async (req: NextRequest) => {
  const caller = await requireUser(req);
  await rateLimit(`wallet-register:${caller.profile.id}`, 20, 60);
  const { address: claimed } = await body(req, Body);
  if (caller.wallet && (!claimed || caller.wallet === claimed)) return ok({ address: caller.wallet });
  if (caller.wallet) throw conflict("A different wallet is already linked to this account.");

  let match: { address: string; walletId: string | null } | undefined;
  for (let attempt = 0; attempt < LOOKUPS && !match; attempt++) {
    if (attempt > 0) await wait(600 * attempt);
    const identity = await getPrivyIdentity(caller.privyUserId);
    match = claimed ? identity.stellarWallets.find((w) => w.address === claimed) : identity.stellarWallets[0];
  }
  if (!match) {
    if (claimed) throw forbidden("That address is not a Stellar wallet owned by your Privy account.");
    throw new HttpError(409, "Your wallet is still being set up. Try again in a moment.", "WALLET_PENDING");
  }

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
