/**
 * Live check of the Week 1 test page's server code on Stellar testnet.
 *
 * The same functions the page's API route calls (lib/server/week1.ts) build each
 * transaction; it is signed the way the app signs (a raw signature over the
 * transaction hash, attached and verified by attachSignature) and sent to the
 * deployed handle_registry and creator_pay contracts. The only stand-in is the
 * key: fresh test wallets sign instead of a Senda login.
 *
 * Run: pnpm test:live
 * Needs: WEEK1_TEST_ENABLED=true, SOROBAN_HANDLE_REGISTRY_CONTRACT_ID and
 * SOROBAN_CREATOR_PAY_CONTRACT_ID. Skipped without them. Uses free test money only.
 */
import { randomBytes } from "node:crypto";
import { Keypair, type Transaction } from "@stellar/stellar-sdk";
import { beforeAll, describe, expect, it, vi } from "vitest";

// Usernames come from the app's database. There is none here, so every address is shown without a name.
vi.mock("@/lib/server/supabase", () => ({
  db: () => ({ from: () => ({ select: () => ({ in: () => ({ eq: async () => ({ data: [], error: null }) }) }) }) }),
  must: <T,>(r: { data: T }) => r.data,
}));

import { buildClaimTx, buildListTx, buildPurchaseTx, handleOf, lookupHandle, newPost, readPost, week1Config } from "@/lib/server/week1";
import { getBalances } from "@/lib/stellar/account";
import { toStroops } from "@/lib/stellar/amount";
import { attachSignature, submitSoroban, TxBuildError } from "@/lib/stellar/tx";
import { partsOf } from "@/lib/week1";

const cfg = week1Config();
const log: string[] = [];

async function fresh(): Promise<Keypair> {
  const kp = Keypair.random();
  for (let i = 0; i < 3; i++) {
    const r = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
    if (r.ok) return kp;
    await new Promise((res) => setTimeout(res, 2000));
  }
  throw new Error("Friendbot did not fund the test wallet");
}

async function signAndSend(tx: Transaction, kp: Keypair, label: string) {
  const sig = `0x${Buffer.from(kp.sign(tx.hash())).toString("hex")}`;
  const signed = attachSignature(tx.toXDR(), kp.publicKey(), sig);
  const r = await submitSoroban(signed, 60_000);
  log.push(`${label}: ${r.status} ${r.hash}`);
  expect(r.status, `${label} ${"error" in r ? r.error : ""}`).toBe("confirmed");
  return r.hash;
}
const xlm = async (addr: string) => toStroops((await getBalances(addr)).xlm);
const refusal = async (build: Promise<Transaction>) => build.then(() => "built", (e) => (e instanceof TxBuildError ? e.message : `other: ${(e as Error).message}`));

describe.skipIf(!cfg.on)("live testnet: the Week 1 test page's calls", () => {
  let writer: Keypair, editor: Keypair, buyer: Keypair;
  beforeAll(async () => { [writer, editor, buyer] = await Promise.all([fresh(), fresh(), fresh()]); });

  it("claims a handle, reads it back, and refuses a second claim in plain words", async () => {
    const handle = `t_${randomBytes(6).toString("hex")}`;
    expect(await handleOf(writer.publicKey())).toBeNull();
    const before = await lookupHandle(handle);
    expect(before).toMatchObject({ available: true, reserved: false, owner: null });

    await signAndSend(await buildClaimTx(writer.publicKey(), handle), writer, `claim @${handle}`);

    expect(await handleOf(writer.publicKey())).toBe(handle);
    expect(await lookupHandle(handle)).toMatchObject({ available: false, owner: writer.publicKey(), target: writer.publicKey() });
    // Taken by someone else; one handle per wallet; a reserved name; a name the contract's rule refuses.
    expect(await refusal(buildClaimTx(editor.publicKey(), handle))).toBe("That handle is already taken.");
    expect(await refusal(buildClaimTx(writer.publicKey(), `u_${randomBytes(6).toString("hex")}`))).toBe("This wallet already has a handle. One wallet holds one handle.");
    expect(await refusal(buildClaimTx(editor.publicKey(), "senda"))).toBe("That handle is reserved and cannot be claimed.");
    expect(await refusal(buildClaimTx(editor.publicKey(), "Not Valid"))).toBe("That handle is not valid. Use 3 to 20 letters, numbers or underscores.");
  });

  it("lists a post shared 60/40, sells it once, and pays each person their part", async () => {
    const price = toStroops("10");
    const splits = [{ to: writer.publicKey(), bps: 6000 }, { to: editor.publicKey(), bps: 4000 }];
    const post = newPost(writer.publicKey());
    await signAndSend(await buildListTx({ creator: writer.publicKey(), salt: post.salt, asset: "XLM", price, splits }), writer, "list_post");

    // The id worked out before signing is the id the contract gave the post.
    const listed = await readPost(post.id, buyer.publicKey());
    expect(listed).toMatchObject({ id: post.id, creator: writer.publicKey(), asset: "XLM", active: true, sold: 0, access: false, mine: false });
    expect(listed!.shares.map((s) => [s.address, s.percent, toStroops(s.amount)])).toEqual([[writer.publicKey(), "60", toStroops("6")], [editor.publicKey(), "40", toStroops("4")]]);
    expect((await readPost(post.id, editor.publicKey()))).toMatchObject({ access: true, mine: true });

    const [w0, e0, b0] = await Promise.all([xlm(writer.publicKey()), xlm(editor.publicKey()), xlm(buyer.publicKey())]);
    await signAndSend(await buildPurchaseTx(buyer.publicKey(), post.id), buyer, "purchase");
    const [w1, e1, b1] = await Promise.all([xlm(writer.publicKey()), xlm(editor.publicKey()), xlm(buyer.publicKey())]);

    // Each person is paid their part less Senda's fee, in the 60/40 proportion; the buyer pays the price and a network fee.
    const [wPart, ePart] = partsOf(price, [6000, 4000]);
    const [wGot, eGot] = [w1 - w0, e1 - e0];
    expect(wGot).toBeGreaterThan(0n); expect(wGot).toBeLessThanOrEqual(wPart);
    expect(eGot).toBeGreaterThan(0n); expect(eGot).toBeLessThanOrEqual(ePart);
    expect(wGot * 4000n).toBe(eGot * 6000n);
    expect(b0 - b1).toBeGreaterThanOrEqual(price);
    expect(b0 - b1).toBeLessThan(price + toStroops("1"));
    log.push(`writer +${wGot} of ${wPart}, editor +${eGot} of ${ePart}, buyer -${b0 - b1} (stroops)`);

    expect(await readPost(post.id, buyer.publicKey())).toMatchObject({ sold: 1, access: true, mine: false });
    expect(await refusal(buildPurchaseTx(buyer.publicKey(), post.id))).toBe("You already have access to this post, or you are one of the people it pays.");
    expect(await refusal(buildPurchaseTx(editor.publicKey(), post.id))).toBe("You already have access to this post, or you are one of the people it pays.");
    expect(await readPost("ab".repeat(32), buyer.publicKey())).toBeNull();
    console.log(log.join("\n"));
  });

  it("refuses shares the contract would refuse, before anything is signed", async () => {
    const p = newPost(writer.publicKey());
    const bad = (splits: { to: string; bps: number }[], price = toStroops("1")) => refusal(buildListTx({ creator: writer.publicKey(), salt: p.salt, asset: "XLM", price, splits }));
    const sharesMessage = "The shares are not valid. Use 1 to 5 different people with shares that add up to 100%.";
    expect(await bad([{ to: writer.publicKey(), bps: 5000 }, { to: editor.publicKey(), bps: 4000 }])).toBe(sharesMessage);
    expect(await bad([{ to: writer.publicKey(), bps: 5000 }, { to: writer.publicKey(), bps: 5000 }])).toBe(sharesMessage);
    expect(await bad([{ to: writer.publicKey(), bps: 9999 }, { to: editor.publicKey(), bps: 1 }], 1n)).toBe("The price is too small to share that way.");
  });
});
