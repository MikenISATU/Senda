import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser, requireWallet, walletOf } from "@/lib/server/auth";
import { bad, body, notFound, ok, rateLimit, route } from "@/lib/server/http";
import { createIntent } from "@/lib/server/intents";
import { db } from "@/lib/server/supabase";
import { buildClaimTx, buildListTx, buildPurchaseTx, handleOf, lookupHandle, newPost, readPost, requireWeek1, week1Config } from "@/lib/server/week1";
import { formatAmount, toStroops } from "@/lib/stellar/amount";
import { network } from "@/lib/stellar/network";
import { handleProblem, partsOf, percentToBps, sharesProblem, tidyHandle, type Week1State } from "@/lib/week1";

const EXPLORER = "https://stellar.expert/explorer/testnet";

/**
 * The Week 1 test page reads through here:
 *   GET /api/week1                the page's state and the caller's own handle
 *   GET /api/week1?handle=name    what the registry says about a handle
 *   GET /api/week1?post=<id>      a post as the paid post contract holds it
 */
export const GET = route(async (req: NextRequest) => {
  const c = await requireUser(req);
  const cfg = week1Config();
  if (!cfg.on) return ok({ enabled: false, reason: cfg.reason } satisfies Week1State);
  await rateLimit(`week1:read:${c.profile.id}`, 120, 60);

  const handle = req.nextUrl.searchParams.get("handle");
  if (handle !== null) {
    const problem = handleProblem(handle);
    if (problem) throw bad(problem);
    return ok(await lookupHandle(tidyHandle(handle)));
  }
  const post = req.nextUrl.searchParams.get("post");
  if (post !== null) {
    const found = await readPost(post.trim().toLowerCase(), c.wallet);
    if (!found) throw notFound("No post with that ID on the contract.");
    return ok(found);
  }
  return ok({
    enabled: true,
    network: network().isTestnet ? "testnet" : "mainnet",
    contracts: { handleRegistry: cfg.handleRegistry, creatorPay: cfg.creatorPay },
    explorer: EXPLORER,
    me: { username: c.profile.username ?? "", wallet: c.wallet, handle: c.wallet ? await handleOf(c.wallet) : null },
  } satisfies Week1State);
});

const Action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("claim"), handle: z.string().max(40) }),
  z.object({
    action: z.literal("list"),
    asset: z.enum(["XLM", "USDC"]),
    price: z.string().max(20),
    shares: z.array(z.object({ username: z.string().max(40), percent: z.string().max(8) })).min(1).max(5),
  }),
  z.object({ action: z.literal("buy"), postId: z.string().regex(/^[0-9a-fA-F]{64}$/, "That is not a post ID.") }),
]);

/**
 * Prepares one contract call for the caller to sign. Nothing is sent here: the caller reviews
 * the summary, signs with their own wallet, and /api/tx/submit sends it, as for every payment.
 */
export const POST = route(async (req: NextRequest) => {
  const c = await requireUser(req);
  requireWeek1();
  const me = requireWallet(c);
  await rateLimit(`week1:act:${c.profile.id}`, 20, 60);
  const b = await body(req, Action);

  if (b.action === "claim") {
    const problem = handleProblem(b.handle);
    if (problem) throw bad(problem);
    const handle = tidyHandle(b.handle);
    const tx = await buildClaimTx(me, handle);
    return ok(await createIntent({
      caller: c, kind: "contract_test", provider: "soroban", tx,
      payload: { week1: "claim", handle },
      summary: {
        title: `Claim the handle @${handle}`,
        lines: [
          { label: "Handle", value: `@${handle}` },
          { label: "It will point to", value: "Your wallet" },
          { label: "Contract", value: "handle_registry (Week 1)", detail: true },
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
