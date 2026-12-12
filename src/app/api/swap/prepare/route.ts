import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser, requireWallet } from "@/lib/server/auth";
import { DESK_NAME, deskAddress, deskOffer } from "@/lib/server/desk";
import { bad, body, ok, rateLimit, route } from "@/lib/server/http";
import { createIntent } from "@/lib/server/intents";
import { assertCanSwap, marketCheck, marketLine, parseSend, quoteSwap, SWAP_SLIPPAGE_BPS } from "@/lib/server/swap";
import { formatAmount } from "@/lib/stellar/amount";
import { asset } from "@/lib/stellar/network";
import { buildDeskSwapTx, buildSwapTx } from "@/lib/stellar/tx";

/**
 * Swap XLM for USDC or USDC for XLM inside the user's own wallet. Senda takes no fee.
 *
 * Test network: the swap is done with Senda's test swap pool at the live
 * market price. The amounts are fixed, so the person gets exactly what the
 * review screen shows, or nothing moves.
 *
 * Otherwise: Stellar's built-in exchange. The price is fetched fresh here, and
 * the transaction refuses to complete if the user would get less than the
 * "at least" amount shown.
 */
export const POST = route(async (req: NextRequest) => {
  const c = await requireUser(req);
  const from = requireWallet(c);
  await rateLimit(`swap:${c.profile.id}`, 20, 60);
  const b = await body(req, z.object({
    from: z.enum(["XLM", "USDC"]), amount: z.string().trim().max(24), idempotencyKey: z.string().max(80).optional(),
    // What the form was showing. If it showed the market-price pool and the pool can no longer do it, stop instead of quietly switching.
    mode: z.enum(["pool", "exchange"]).optional(),
  }));

  const offer = await deskOffer(c.profile.id, b.from, parseSend(b.from, b.amount));
  const pool = offer.ok ? deskAddress() : null;
  if (offer.ok && pool) {
    const d = offer.quote;
    await assertCanSwap(from, d);
    const tx = await buildDeskSwapTx(from, pool, { send: asset(d.from), sendStroops: d.send, receive: asset(d.to), receiveStroops: d.receive });
    return ok(
      await createIntent({
        caller: c,
        kind: "payment", // no other person is paid, so no extra records are created
        provider: "stellar",
        tx,
        idempotencyKey: b.idempotencyKey,
        payload: {
          swap: true, desk: true, from: d.from, to: d.to,
          send: formatAmount(d.send, 7), receive: formatAmount(d.receive, 7), minReceive: formatAmount(d.receive, 7),
          rate: d.rate, priceSource: d.source, usdValue: d.usd.toFixed(7),
        },
        summary: {
          title: `Swap ${formatAmount(d.send, 7)} ${d.from} for ${d.to}`,
          lines: [
            { label: "You pay", value: `${formatAmount(d.send, 7)} ${d.from}` },
            { label: "You get", value: `${formatAmount(d.receive, 7)} ${d.to}` },
            { label: `Live market price (${d.source})`, value: `1 ${d.from} = ${d.rate} ${d.to}` },
            { label: "Swapped with", value: DESK_NAME },
            { label: "Senda fee", value: "None" },
            { label: "If the price moves a lot", value: "The swap is cancelled. Nothing moves." },
          ],
        },
      }),
    );
  }
  if (b.mode === "pool") throw bad(offer.ok || !offer.reason ? "The market-price swap isn't available right now. Check the new price and try again." : `${offer.reason} Check the new price and try again.`);

  const q = await quoteSwap(b.from, b.amount);
  await assertCanSwap(from, q);
  const market = await marketCheck(q);
  const tx = await buildSwapTx(from, { send: asset(q.from), sendStroops: q.send, receive: asset(q.to), minReceiveStroops: q.minReceive, path: q.path });
  return ok(
    await createIntent({
      caller: c,
      kind: "payment", // a payment to yourself: no recipient, so no extra records are created
      provider: "stellar",
      tx,
      idempotencyKey: b.idempotencyKey,
      payload: { swap: true, from: q.from, to: q.to, send: formatAmount(q.send, 7), receive: formatAmount(q.receive, 7), minReceive: formatAmount(q.minReceive, 7) },
      summary: {
        title: `Swap ${formatAmount(q.send, 7)} ${q.from} for ${q.to}`,
        lines: [
          { label: "You pay", value: `${formatAmount(q.send, 7)} ${q.from}` },
          { label: "You get about", value: `${formatAmount(q.receive, 4)} ${q.to}` },
          { label: "At least", value: `${formatAmount(q.minReceive, 4)} ${q.to}` },
          { label: "Price", value: `1 ${q.from} = ${q.rate} ${q.to}` },
          ...(market ? [{ label: `Market price (${market.source})`, value: `1 ${q.from} = ${market.rate} ${q.to}` }, { label: "This swap is", value: marketLine(market) }] : []),
          { label: "Senda fee", value: "None" },
          { label: "If the price drops", value: `More than ${SWAP_SLIPPAGE_BPS / 100}% and the swap is cancelled. Nothing moves.` },
        ],
      },
    }),
  );
});
