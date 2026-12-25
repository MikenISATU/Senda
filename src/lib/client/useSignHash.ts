"use client";

import { useSignRawHash } from "@privy-io/react-auth/extended-chains";
import { useCallback } from "react";

/**
 * Asks the person's own wallet to sign 32 bytes, and returns the signature as 0x-prefixed hex.
 * Payments go through useTx, which shows the review screen first. This is for the one other thing
 * a wallet signs: an approval that someone else's transaction carries (see lib/stellar/authEntry.ts).
 * A screen that uses it must say plainly what is being approved before calling it.
 */
export function useSignHash() {
  const { signRawHash } = useSignRawHash();
  return useCallback(async (address: string, hashHex: string) => (await signRawHash({ address, chainType: "stellar", hash: `0x${hashHex}` })).signature, [signRawHash]);
}
