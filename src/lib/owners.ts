/**
 * The line under a premium post that says how many people own it.
 *
 * A post can be owned by any number of people: buying it makes you one of its owners, not the only one.
 * The words say so in each case, so nobody expects to be the sole owner.
 */
export function ownersLine(owners: number, view: "seller" | "owner" | "visitor"): string {
  const n = Math.max(0, Math.floor(owners));
  if (view === "seller") return n === 0 ? "No owners yet. Any number of people can buy it." : `${n} ${n === 1 ? "owner" : "owners"}. More people can still buy it.`;
  if (view === "owner") {
    // The viewer is one of the owners, so there are n - 1 others.
    const others = Math.max(0, n - 1);
    return others === 0 ? "You are the first owner. Others can own it too." : `You and ${others} ${others === 1 ? "other" : "others"} own it.`;
  }
  return n === 0 ? "No owners yet. Anyone can own it." : `${n} ${n === 1 ? "owner" : "owners"}. You can own it too.`;
}
