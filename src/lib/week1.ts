/**
 * Rules for the Week 1 test page, shared by the screen and the server.
 * They mirror the two contracts so a mistake is caught before anything is signed:
 *   handle_registry: a handle is 3 to 20 characters of a-z, 0-9 and "_"
 *   creator_pay:     1 to 5 co-creators, each with a share above 0, no one twice, shares totalling 100%
 */
export const HANDLE_MIN = 3;
export const HANDLE_MAX = 20;
export const MAX_CREATORS = 5;
export const BPS_TOTAL = 10_000;

/** Tidies what was typed into the form a handle is stored in: no "@", no spaces, lower case. */
export const tidyHandle = (typed: string) => typed.trim().replace(/^@/, "").toLowerCase();

/** The problem with a handle, in plain words, or null when it follows the contract's rule. */
export function handleProblem(typed: string): string | null {
  const h = tidyHandle(typed);
  if (h.length < HANDLE_MIN) return `Use at least ${HANDLE_MIN} characters.`;
  if (h.length > HANDLE_MAX) return `Use ${HANDLE_MAX} characters or fewer.`;
  if (!/^[a-z0-9_]+$/.test(h)) return "Use only letters, numbers and the underscore.";
  return null;
}

export type ShareInput = { username: string; percent: string };

/** "12.5" percent is 1250 basis points. Up to two decimals; anything else is null. */
export function percentToBps(percent: string): number | null {
  const t = percent.trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
  const [whole, part = ""] = t.split(".");
  return Number(whole) * 100 + Number(part.padEnd(2, "0"));
}

/** The problem with a list of shares, or null. Names are compared without "@" and without regard to case. */
export function sharesProblem(shares: ShareInput[]): string | null {
  if (shares.length < 1) return "Add at least one person to be paid.";
  if (shares.length > MAX_CREATORS) return `A post can be shared between ${MAX_CREATORS} people at most.`;
  const names = shares.map((s) => tidyHandle(s.username));
  if (names.some((n) => !n)) return "Every share needs a username.";
  if (new Set(names).size !== names.length) return "Each person can appear only once.";
  const bps = shares.map((s) => percentToBps(s.percent));
  if (bps.some((b) => b === null || b <= 0)) return "Every share needs a percentage above 0, with two decimals at most.";
  const total = (bps as number[]).reduce((a, b) => a + b, 0);
  if (total !== BPS_TOTAL) return `The shares add up to ${(total / 100).toString()}%. They must add up to 100%.`;
  return null;
}

/**
 * Each person's part of the price, in the smallest unit, worked out the way the contract does:
 * everyone but the last gets price x share, rounded down; the last gets whatever is left.
 */
export function partsOf(price: bigint, bps: number[]): bigint[] {
  let left = price;
  return bps.map((b, i) => {
    const part = i === bps.length - 1 ? left : (price * BigInt(b)) / BigInt(BPS_TOTAL);
    left -= part;
    return part;
  });
}

export type Week1State = {
  enabled: boolean;
  /** Why the page is off, when it is. */
  reason?: string;
  network?: string;
  contracts?: { handleRegistry: string; creatorPay: string };
  explorer?: string;
  /** Which test page this is: 1 uses the first handle registry (`update` re-points), 2 the one in use (`update` renames). */
  version?: Week1Version;
  /**
   * Page 2: `renameAt` is when the handle can next be renamed (an ISO time), or null when it has never been renamed. It may be in the past.
   * Page 1: `pointsTo` is the wallet payments to the handle go to; `pointsToUsername` is its Senda name, when it has one.
   */
  me?: { username: string; wallet: string | null; handle: string | null; renameAt?: string | null; pointsTo?: string | null; pointsToUsername?: string | null };
};

/**
 * The Week 1 test page has one address and a switch at the top. Both choices share creator_pay
 * and differ only in the handle registry they call:
 *   2  the registry in use, where `update` renames a handle (7 days between renames). The page opens on this one.
 *   1  the first registry, where `update` points a handle at another wallet (forwarding).
 */
export type Week1Version = 1 | 2;
/** What the switch shows for each registry. */
export const WEEK1_TABS: { version: Week1Version; name: string; does: string }[] = [
  { version: 2, name: "Registry 2", does: "update renames" },
  { version: 1, name: "Registry 1", does: "update forwards" },
];
/** Reads the registry named in a page address (?registry=1 or 2). Anything else means the registry in use. */
export const week1VersionFrom = (value: string | null | undefined): Week1Version => (value === "1" ? 1 : 2);

export type Week1Handle = {
  handle: string; available: boolean; reserved: boolean; owner: string | null; ownerUsername: string | null;
  /** Page 2 only. */
  renameAt?: string | null;
  /** Page 1 only: where the handle points, which there can differ from its owner. */
  target?: string | null; targetUsername?: string | null;
};

/**
 * A hand-over waiting for its owner's approval. `hash` is what the owner's wallet signs: an approval of
 * exactly "give this handle to this wallet", good for about `validMinutes`. Nothing changes on Stellar until
 * the receiver accepts with the transfer code.
 */
export type Week1HandOver = { handle: string; to: string; toWallet: string; approval: string; hash: string; signer: string; validMinutes: number };
export type Week1TransferCode = { code: string; handle: string; to: string | null; toWallet: string };

export type Week1Post = {
  id: string;
  creator: string; creatorUsername: string | null;
  asset: string; price: string;
  active: boolean; sold: number;
  shares: { address: string; username: string | null; percent: string; amount: string }[];
  /** Whether the person looking has access: creators always do, a buyer once they have paid. */
  access: boolean;
  /** True when the person looking is the lister or one of the people paid, so they cannot buy it. */
  mine: boolean;
};
