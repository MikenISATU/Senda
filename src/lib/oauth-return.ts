/**
 * True when a page address is a return from Google sign-in: Privy sends the person back with these in the address
 * and needs a moment to finish signing them in. Until it has, the page should say so instead of showing the empty form.
 */
export function isOAuthReturn(search: string): boolean {
  const q = new URLSearchParams(search);
  return q.has("privy_oauth_code") || q.has("privy_oauth_state");
}

/** How long the "signing you in" screen is kept before the form comes back, if the sign-in never finishes. */
export const OAUTH_RETURN_WAIT_MS = 20_000;
