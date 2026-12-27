/** A Stellar wallet the sign-in service (Privy) lists for one person. */
export type ListedWallet = { address: string; walletId: string | null };

/**
 * Picks the wallet to link from what Privy lists for this person.
 *
 * The address the browser sends is only a hint. A wallet is returned only if Privy
 * lists it for this person, so nobody can link a wallet they do not own.
 *
 *  - `exact` is true when the pick is the address the browser named (or no address was named).
 *  - `exact` is false when Privy lists a wallet, but not the one the browser named.
 *  - null means Privy lists no Stellar wallet for this person yet.
 */
export function chooseWallet(listed: ListedWallet[], claimed?: string): { wallet: ListedWallet; exact: boolean } | null {
  if (!listed.length) return null;
  if (!claimed) return { wallet: listed[0], exact: true };
  const named = listed.find((w) => w.address === claimed);
  return named ? { wallet: named, exact: true } : { wallet: listed[0], exact: false };
}
