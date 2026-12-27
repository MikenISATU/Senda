import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser, requireWallet, walletOf, type Caller } from "@/lib/server/auth";
import { bad, body, notFound, ok, rateLimit, route } from "@/lib/server/http";
import { createIntent } from "@/lib/server/intents";
import { db } from "@/lib/server/supabase";
import { buildClaimTx, buildListTx, buildPurchaseTx, buildReleaseTx, buildRepointTx, buildTakeHandleTx, buildUpdateTx, finishHandOver, handleOf, lookupHandle, namesOf, newPost, prepareHandOver, readPost, requireWeek1, TRANSFER_VALID_LEDGERS, week1Config } from "@/lib/server/week1";
import { formatAmount, toStroops } from "@/lib/stellar/amount";
import { network } from "@/lib/stellar/network";
import { handleProblem, partsOf, percentToBps, sharesProblem, tidyHandle, type Week1HandOver, type Week1State, type Week1TransferCode, type Week1Version } from "@/lib/week1";

const EXPLORER = "https://stellar.expert/explorer/testnet";
const short = (a: string) => `${a.slice(0, 5)}...${a.slice(-5)}`;

/** The wallet behind a Senda username, in plain-word refusals when there is none. */
async function walletByUsername(c: Caller, me: string, typed: string): Promise<{ username: string; wallet: string; isMe: boolean }> {
  const username = tidyHandle(typed);
  if (!username) throw bad("Type a username.");
  const { data } = await db().from("profiles").select("id, username").eq("username", username).maybeSingle();
  const found = data as { id: string; username: string } | null;
  if (!found) throw bad(`There is no Senda user called @${username}.`);
  const isMe = found.id === c.profile.id;
  const wallet = isMe ? me : await walletOf(found.id);
  if (!wallet) throw bad(`@${username} has no wallet yet.`);
  return { username, wallet, isMe };
}

/** The caller's own handle. Every handle action works on this and nothing else, so nobody can act on a handle they do not hold. */
async function myHandle(me: string, v: Week1Version): Promise<string> {
  const handle = await handleOf(me, v);
  if (!handle) throw bad("Your wallet does not hold a handle yet. Claim one first.");
  return handle;
}

/**
 * The Week 1 test pages read through here:
 *   GET /api/week1                the page's state and the caller's own handle
 *   GET /api/week1?handle=name    what the registry says about a handle
 *   GET /api/week1?post=<id>      a post as the paid post contract holds it
 * Add v=1 for the first test page, which uses the first handle registry. Without it, the registry in use.
 */
export const GET = route(async (req: NextRequest) => {
  const c = await requireUser(req);
  const v: Week1Version = req.nextUrl.searchParams.get("v") === "1" ? 1 : 2;
  const cfg = week1Config(v);
  if (!cfg.on) return ok({ enabled: false, reason: cfg.reason } satisfies Week1State);
  await rateLimit(`week1:read:${c.profile.id}`, 120, 60);

  const handle = req.nextUrl.searchParams.get("handle");
  if (handle !== null) {
    const problem = handleProblem(handle);
    if (problem) throw bad(problem);
    return ok(await lookupHandle(tidyHandle(handle), v));
  }
  const post = req.nextUrl.searchParams.get("post");
  if (post !== null) {
    const found = await readPost(post.trim().toLowerCase(), c.wallet);
    if (!found) throw notFound("No post with that ID on the contract.");
    return ok(found);
  }
  return ok({
    enabled: true,
    version: v,
    network: network().isTestnet ? "testnet" : "mainnet",
    contracts: { handleRegistry: cfg.handleRegistry, creatorPay: cfg.creatorPay },
    explorer: EXPLORER,
    me: await (async () => {
      const handle = c.wallet ? await handleOf(c.wallet, v) : null;
      const found = handle ? await lookupHandle(handle, v) : null;
      const who = { username: c.profile.username ?? "", wallet: c.wallet, handle };
      return v === 1 ? { ...who, pointsTo: found?.target ?? null, pointsToUsername: found?.targetUsername ?? null } : { ...who, renameAt: found?.renameAt ?? null };
    })(),
  } satisfies Week1State);
});

/** Which test page is asking: 1 is the first handle registry, 2 (or nothing) the one in use. */
const page = { v: z.union([z.literal(1), z.literal(2)]).optional() };
const Action = z.discriminatedUnion("action", [
  z.object({ ...page, action: z.literal("claim"), handle: z.string().max(40) }),
  z.object({
    ...page,
    action: z.literal("list"),
    asset: z.enum(["XLM", "USDC"]),
    price: z.string().max(20),
    shares: z.array(z.object({ username: z.string().max(40), percent: z.string().max(8) })).min(1).max(5),
  }),
  z.object({ ...page, action: z.literal("buy"), postId: z.string().regex(/^[0-9a-fA-F]{64}$/, "That is not a post ID.") }),
  // `update` on the registry in use renames a handle. On the first registry it re-points one, which is "repoint" here.
  z.object({ ...page, action: z.literal("update"), handle: z.string().max(40) }),
  z.object({ ...page, action: z.literal("repoint"), username: z.string().max(40) }),
  z.object({ ...page, action: z.literal("release") }),
  z.object({ ...page, action: z.literal("give"), username: z.string().max(40) }),
  z.object({ ...page, action: z.literal("give_signed"), approval: z.string().max(4000), signature: z.string().regex(/^0x[0-9a-fA-F]{128}$/) }),
  z.object({ ...page, action: z.literal("take"), code: z.string().max(4000) }),
]);

/**
 * Prepares one contract call for the caller to sign. Nothing is sent here: the caller reviews
 * the summary, signs with their own wallet, and /api/tx/submit sends it, as for every payment.
 */
export const POST = route(async (req: NextRequest) => {
  const c = await requireUser(req);
  // Off means off for both pages, before anything else is looked at.
  if (!week1Config(1).on && !week1Config(2).on) requireWeek1(2);
  const me = requireWallet(c);
  await rateLimit(`week1:act:${c.profile.id}`, 20, 60);
  const b = await body(req, Action);
  const v: Week1Version = b.v === 1 ? 1 : 2;
  requireWeek1(v);
  const registry = v === 1 ? "first handle_registry (Week 1)" : "handle_registry (Week 1)";

  if (b.action === "claim") {
    const problem = handleProblem(b.handle);
    if (problem) throw bad(problem);
    const handle = tidyHandle(b.handle);
    const tx = await buildClaimTx(me, handle, v);
    return ok(await createIntent({
      caller: c, kind: "contract_test", provider: "soroban", tx,
      payload: { week1: "claim", handle, v },
      summary: {
        title: `Claim the handle @${handle}`,
        lines: [
          { label: "Handle", value: `@${handle}` },
          { label: "It will pay", value: "Your wallet" },
          { label: "Contract", value: registry, detail: true },
        ],
      },
    }));
  }

  // The first registry's `update`: the caller points their own handle at another person's wallet. They still own it.
  if (b.action === "repoint") {
    if (v !== 1) throw bad("This page renames handles. Pointing a handle at another wallet is on the first test page.");
    const handle = await myHandle(me, 1);
    const to = await walletByUsername(c, me, b.username);
    const tx = await buildRepointTx(me, handle, to.wallet);
    return ok(await createIntent({
      caller: c, kind: "contract_test", provider: "soroban", tx,
      payload: { week1: "repoint", handle, target: to.wallet, v },
      summary: {
        title: to.isMe ? `Point @${handle} back at your wallet` : `Point @${handle} at @${to.username}'s wallet`,
        lines: [
          { label: "Handle", value: `@${handle}` },
          { label: "Payments to it will go to", value: to.isMe ? "Your wallet" : `@${to.username} (${short(to.wallet)})` },
          { label: "Owner", value: "Still you" },
          { label: "Contract", value: registry, detail: true },
        ],
      },
    }));
  }

  // The registry's `update` renames the caller's own handle.
  if (b.action === "update") {
    if (v !== 2) throw bad("This page points handles at wallets. Renaming a handle is on the second test page.");
    const handle = await myHandle(me, 2);
    const newHandle = tidyHandle(b.handle);
    const problem = handleProblem(newHandle);
    if (problem) throw bad(problem);
    if (newHandle === handle) throw bad("That is already your handle.");
    const tx = await buildUpdateTx(me, handle, newHandle);
    return ok(await createIntent({
      caller: c, kind: "contract_test", provider: "soroban", tx,
      payload: { week1: "update", handle, newHandle, v },
      summary: {
        title: `Change your handle to @${newHandle}`,
        lines: [
          { label: "From", value: `@${handle}` },
          { label: "To", value: `@${newHandle}` },
          { label: "Your old handle", value: `Nobody can claim @${handle} for 30 days, including you` },
          { label: "Next rename", value: "Possible again in 7 days" },
          { label: "Contract", value: registry, detail: true },
        ],
      },
    }));
  }

  if (b.action === "release") {
    const handle = await myHandle(me, v);
    const tx = await buildReleaseTx(me, handle, v);
    return ok(await createIntent({
      caller: c, kind: "contract_test", provider: "soroban", tx,
      payload: { week1: "release", handle, v },
      summary: {
        title: `Give up the handle @${handle}`,
        lines: [
          { label: "Handle", value: `@${handle}` },
          { label: "After this", value: "Nobody can claim it for 30 days, including you" },
          { label: "Contract", value: registry, detail: true },
        ],
      },
    }));
  }

  // Handing a handle to someone else takes two signatures, so it takes two steps (see lib/server/week1.ts).
  if (b.action === "give") {
    const handle = await myHandle(me, v);
    const to = await walletByUsername(c, me, b.username);
    if (to.isMe) throw bad("You already hold this handle. Pick another person.");
    const theirs = await handleOf(to.wallet, v);
    if (theirs) throw bad(`@${to.username} already holds the handle @${theirs}. One wallet holds one handle.`);
    const prepared = await prepareHandOver(me, handle, to.wallet, v);
    // Nothing is stored and nothing is sent: this only says what the owner is about to approve.
    return ok({ handle, to: to.username, toWallet: to.wallet, approval: prepared.entry, hash: prepared.hash, signer: me, validMinutes: Math.round((TRANSFER_VALID_LEDGERS * 5) / 60) } satisfies Week1HandOver);
  }

  if (b.action === "give_signed") {
    const done = await finishHandOver(me, b.approval, b.signature, v);
    return ok({ code: done.code, handle: done.handle, toWallet: done.to, to: (await namesOf([done.to])).get(done.to) ?? null } satisfies Week1TransferCode);
  }

  if (b.action === "take") {
    const held = await handleOf(me, v);
    if (held) throw bad(`Your wallet already holds @${held}. One wallet holds one handle, so give that one up or hand it over first.`);
    const taken = await buildTakeHandleTx(me, b.code, v);
    const from = (await namesOf([taken.from])).get(taken.from);
    return ok(await createIntent({
      caller: c, kind: "contract_test", provider: "soroban", tx: taken.tx,
      payload: { week1: "take", handle: taken.handle, from: taken.from, v },
      summary: {
        title: `Take the handle @${taken.handle}`,
        lines: [
          { label: "Handle", value: `@${taken.handle}` },
          { label: "From", value: from ? `@${from} (${short(taken.from)})` : short(taken.from) },
          { label: "It will pay", value: "Your wallet" },
          { label: "Approved by", value: "Its current owner, with the transfer code. Your signature completes it." },
          { label: "Contract", value: registry, detail: true },
        ],
      },
    }));
  }

  if (b.action === "list") {
    const problem = sharesProblem(b.shares);
    if (problem) throw bad(problem);
    const price = toStroops(b.price);
    if (price < 100_000n) throw bad("The price must be at least 0.01.");
    if (price > 1_000n * 10_000_000n) throw bad("Keep test prices at 1,000 or less.");
    const names = b.shares.map((s) => tidyHandle(s.username));
    const { data } = await db().from("profiles").select("id, username").in("username", names);
    const byName = new Map(((data ?? []) as { id: string; username: string }[]).map((p) => [p.username, p.id]));
    const splits: { to: string; bps: number; username: string }[] = [];
    for (const [i, name] of names.entries()) {
      const id = byName.get(name);
      if (!id) throw bad(`There is no Senda user called @${name}.`);
      const wallet = id === c.profile.id ? me : await walletOf(id);
      if (!wallet) throw bad(`@${name} has no wallet yet.`);
      splits.push({ to: wallet, bps: percentToBps(b.shares[i].percent) as number, username: name });
    }
    const parts = partsOf(price, splits.map((s) => s.bps));
    if (parts.some((p) => p <= 0n)) throw bad("The price is too small to share that way.");
    const post = newPost(me);
    const tx = await buildListTx({ creator: me, salt: post.salt, asset: b.asset, price, splits });
    const intent = await createIntent({
      caller: c, kind: "contract_test", provider: "soroban", tx,
      payload: { week1: "list", postId: post.id, salt: post.salt, asset: b.asset },
      summary: {
        title: `List a post for ${formatAmount(price, 7)} ${b.asset}`,
        lines: [
          { label: "Price", value: `${formatAmount(price, 7)} ${b.asset}` },
          ...splits.map((s, i) => ({ label: `@${s.username} (${s.bps / 100}%)`, value: `${formatAmount(parts[i], 7)} ${b.asset}` })),
          { label: "Fee", value: "Senda's fee comes out of each share when someone buys" },
          { label: "Post ID", value: post.id, detail: true },
          { label: "Contract", value: "creator_pay (Week 1)", detail: true },
        ],
      },
    });
    return ok({ ...intent, postId: post.id });
  }

  if (b.action !== "buy") throw bad("Unknown action.");
  const postId = b.postId.toLowerCase();
  const post = await readPost(postId, me);
  if (!post) throw notFound("No post with that ID on the contract.");
  if (!post.active) throw bad("That post is not for sale.");
  if (post.mine) throw bad("You are one of the people this post pays, so you already have access. Buy it from another account.");
  if (post.access) throw bad("You have already bought this post.");
  const tx = await buildPurchaseTx(me, postId);
  return ok(await createIntent({
    caller: c, kind: "contract_test", provider: "soroban", tx,
    payload: { week1: "buy", postId },
    summary: {
      title: `Buy this post for ${formatAmount(toStroops(post.price), 7)} ${post.asset}`,
      lines: [
        { label: "You pay", value: `${formatAmount(toStroops(post.price), 7)} ${post.asset}` },
        ...post.shares.map((s) => ({ label: `${s.username ? `@${s.username}` : `${s.address.slice(0, 5)}...${s.address.slice(-5)}`} (${s.percent}%)`, value: `${formatAmount(toStroops(s.amount), 7)} ${post.asset}` })),
        { label: "Fee", value: "Senda's fee comes out of each share" },
        { label: "Post ID", value: postId, detail: true },
        { label: "Contract", value: "creator_pay (Week 1)", detail: true },
      ],
    },
  }));
});
