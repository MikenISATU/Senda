import { describe, expect, it } from "vitest";
import { chooseWallet } from "@/lib/wallet-link";

const A = { address: "GD3SXKJ6EW5PEZZUBHVXHFUJS3RQLQ7UE4XBVQUESDWB3LNWYFVQ4DOA", walletId: "w-a" };
const B = { address: "GCWPFDF4UQ2VYQH3PSOIXRBEWBRPIQH2WY4NXEVT5BCZQHHZYV7W66SX", walletId: "w-b" };
const STRANGER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

describe("choosing the wallet to link at sign-up", () => {
  it("links nothing while Privy lists no wallet yet, whether or not the browser named one", () => {
    // This is the first-sign-in case: the wallet was made a moment ago and Privy has not listed it yet.
    // It must read as "not ready yet" (the browser tries again), never as "not yours".
    expect(chooseWallet([], undefined)).toBeNull();
    expect(chooseWallet([], A.address)).toBeNull();
  });

  it("links the wallet the browser named when Privy lists it", () => {
    expect(chooseWallet([A], A.address)).toEqual({ wallet: A, exact: true });
    expect(chooseWallet([B, A], A.address)).toEqual({ wallet: A, exact: true });
  });

  it("links the wallet Privy lists when the browser named none", () => {
    expect(chooseWallet([A, B], undefined)).toEqual({ wallet: A, exact: true });
  });

  it("never links an address on the browser's word alone", () => {
    // The browser names an address Privy does not list for this person. The pick is still one of the person's own wallets.
    const pick = chooseWallet([A], STRANGER);
    expect(pick).toEqual({ wallet: A, exact: false });
    expect(pick?.wallet.address).not.toBe(STRANGER);
    // With nothing listed there is nothing to link, however the address is worded.
    expect(chooseWallet([], STRANGER)).toBeNull();
  });
});
