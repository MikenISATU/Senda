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
 * Needs: WEEK1_TEST_ENABLED=true, SOROBAN_HANDLE_REGISTRY_CONTRACT_ID, SOROBAN_HANDLE_REGISTRY_V1_CONTRACT_ID and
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

import { buildClaimTx, buildListTx, buildPurchaseTx, buildReleaseTx, buildRepointTx, buildTakeHandleTx, buildUpdateTx, finishHandOver, handleOf, lookupHandle, newPost, prepareHandOver, readPost, readTransferCode, week1Config } from "@/lib/server/week1";
import { getBalances } from "@/lib/stellar/account";
import { toStroops } from "@/lib/stellar/amount";
import { HttpError } from "@/lib/server/http";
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
const refusal = async (build: Promise<unknown>) => build.then(() => "built", (e) => (e instanceof TxBuildError || e instanceof HttpError ? e.message : `other: ${(e as Error).message}`));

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
    expect(await lookupHandle(handle)).toMatchObject({ available: false, owner: writer.publicKey(), renameAt: null });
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

  it("renames a handle, hands it over with both people's signatures, and gives it up", async () => {
    const [owner, receiver, other] = await Promise.all([fresh(), fresh(), fresh()]);
    const first = `h_${randomBytes(6).toString("hex")}`;
    const handle = `r_${randomBytes(6).toString("hex")}`;
    await signAndSend(await buildClaimTx(owner.publicKey(), first), owner, `claim @${first}`);
    expect(await lookupHandle(first)).toMatchObject({ owner: owner.publicKey(), renameAt: null });

    // update: the handle gets a new name. The old one belongs to nobody and cannot be claimed for 30 days.
    expect(await refusal(buildUpdateTx(owner.publicKey(), first, first))).toBe("That is already your handle.");
    expect(await refusal(buildUpdateTx(owner.publicKey(), first, "senda"))).toBe("That handle is reserved and cannot be claimed.");
    await signAndSend(await buildUpdateTx(owner.publicKey(), first, handle), owner, `update @${first} to @${handle}`);
    expect(await lookupHandle(handle)).toMatchObject({ owner: owner.publicKey(), available: false });
    expect(await handleOf(owner.publicKey())).toBe(handle);
    expect(await lookupHandle(first)).toMatchObject({ available: false, reserved: false, owner: null });
    expect(await refusal(buildClaimTx(other.publicKey(), first))).toBe("That handle was given up recently and is not free yet.");
    // The next rename is 7 days away, and the page is told when.
    const wait = new Date((await lookupHandle(handle)).renameAt!).getTime() - Date.now();
    expect(wait).toBeGreaterThan(6.9 * 24 * 3600 * 1000);
    expect(wait).toBeLessThan(7.1 * 24 * 3600 * 1000);
    expect(await refusal(buildUpdateTx(owner.publicKey(), handle, `x_${randomBytes(6).toString("hex")}`))).toBe("This handle was renamed less than 7 days ago. It can be renamed again 7 days after its last rename.");

    // transfer, step 1: the owner approves "give @handle to the receiver". The wallet signs 32 bytes, as it does for a payment.
    const prepared = await prepareHandOver(owner.publicKey(), handle, receiver.publicKey());
    const sign = (kp: Keypair) => `0x${Buffer.from(kp.sign(Buffer.from(prepared.hash, "hex"))).toString("hex")}`;
    // Someone else's signature on the owner's approval is refused, and so is an approval started by a wallet that does not hold the handle.
    expect(await refusal(finishHandOver(owner.publicKey(), prepared.entry, sign(other)))).toBe("Your wallet's signature did not match. Nothing was approved. Try again.");
    expect(await refusal(finishHandOver(other.publicKey(), prepared.entry, sign(other)))).toBe("That approval is for a different wallet.");
    expect(await refusal(prepareHandOver(other.publicKey(), handle, receiver.publicKey()))).toBe("Only the wallet that holds this handle can give it away.");
    const { code } = await finishHandOver(owner.publicKey(), prepared.entry, sign(owner));
    expect(readTransferCode(code)).toMatchObject({ handle, from: owner.publicKey(), to: receiver.publicKey() });
    // Nothing has changed on Stellar yet.
    expect(await lookupHandle(handle)).toMatchObject({ owner: owner.publicKey() });

    // The code is of no use to anyone but the receiver it names, and a changed code is not a code.
    expect(await refusal(buildTakeHandleTx(other.publicKey(), code))).toBe("This code was made for a different account. Sign in as the person it was made for.");
    expect(await refusal(buildTakeHandleTx(receiver.publicKey(), `${code.slice(0, 40)}${code[40] === "A" ? "B" : "A"}${code.slice(41)}`))).toMatch(/^That (is not a transfer code\. Paste the whole code\.|transfer code is not complete\. Ask for a new one\.)$/);
    expect(await refusal(buildTakeHandleTx(receiver.publicKey(), prepared.entry))).toBe("That transfer code is not complete. Ask for a new one.");

    // transfer, step 2: the receiver signs the transaction that carries the owner's approval.
    const take = await buildTakeHandleTx(receiver.publicKey(), code);
    expect(take).toMatchObject({ handle, from: owner.publicKey() });
    await signAndSend(take.tx, receiver, "transfer");
    expect(await lookupHandle(handle)).toMatchObject({ owner: receiver.publicKey() });
    // The wait after a rename moved with the handle.
    expect(await refusal(buildUpdateTx(receiver.publicKey(), handle, `y_${randomBytes(6).toString("hex")}`))).toBe("This handle was renamed less than 7 days ago. It can be renamed again 7 days after its last rename.");
    expect(await handleOf(owner.publicKey())).toBeNull();
    expect(await handleOf(receiver.publicKey())).toBe(handle);
    // A used code cannot be used again.
    expect(await refusal(buildTakeHandleTx(receiver.publicKey(), code))).toBe("That transfer code can no longer be used. The handle is not held by the person who made it.");

    // release: the handle is gone from its owner, and nobody can claim it for 30 days.
    await signAndSend(await buildReleaseTx(receiver.publicKey(), handle), receiver, "release");
    expect(await lookupHandle(handle)).toMatchObject({ available: false, reserved: false, owner: null });
    expect(await handleOf(receiver.publicKey())).toBeNull();
    expect(await refusal(buildClaimTx(owner.publicKey(), handle))).toBe("That handle was given up recently and is not free yet.");
    console.log(log.slice(-4).join("\n"));
  });

  // Skipped when the first registry's address is not set: the other tests do not need it.
  it.skipIf(!week1Config(1).on)("keeps the first test page working on the first registry, where update points a handle at another wallet", async () => {
    const [owner, other] = await Promise.all([fresh(), fresh()]);
    const handle = `f_${randomBytes(6).toString("hex")}`;
    await signAndSend(await buildClaimTx(owner.publicKey(), handle, 1), owner, `first registry: claim @${handle}`);
    expect(await lookupHandle(handle, 1)).toMatchObject({ owner: owner.publicKey(), target: owner.publicKey() });
    // The two registries are separate: the handle exists on the first one only.
    expect(await handleOf(owner.publicKey(), 1)).toBe(handle);
    expect(await handleOf(owner.publicKey(), 2)).toBeNull();
    expect(await lookupHandle(handle, 2)).toMatchObject({ available: true, owner: null });

    // update on the first registry: payments go to another wallet, the owner is unchanged.
    await signAndSend(await buildRepointTx(owner.publicKey(), handle, other.publicKey()), owner, "first registry: update");
    expect(await lookupHandle(handle, 1)).toMatchObject({ owner: owner.publicKey(), target: other.publicKey() });

    // The hand-over works there too, and a code from one page is not a code on the other.
    const prepared = await prepareHandOver(owner.publicKey(), handle, other.publicKey(), 1);
    const signature = `0x${Buffer.from(owner.sign(Buffer.from(prepared.hash, "hex"))).toString("hex")}`;
    const { code } = await finishHandOver(owner.publicKey(), prepared.entry, signature, 1);
    expect(await refusal(buildTakeHandleTx(other.publicKey(), code, 2))).toBe("That is not a transfer code. Paste the whole code.");
    await signAndSend((await buildTakeHandleTx(other.publicKey(), code, 1)).tx, other, "first registry: transfer");
    expect(await lookupHandle(handle, 1)).toMatchObject({ owner: other.publicKey(), target: other.publicKey() });

    await signAndSend(await buildReleaseTx(other.publicKey(), handle, 1), other, "first registry: release");
    expect(await lookupHandle(handle, 1)).toMatchObject({ available: false, owner: null });
    console.log(log.slice(-4).join("\n"));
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
