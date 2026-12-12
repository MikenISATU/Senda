import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser, requireWallet } from "@/lib/server/auth";
import { bad, body, forbidden, notFound, ok, rateLimit, route } from "@/lib/server/http";
import { preparePayment } from "@/lib/server/payments";
import { db, must } from "@/lib/server/supabase";

type Ctx = { params: Promise<{ id: string }> };

const Body = z.object({
  asset: z.enum(["XLM", "USDC"]),
  amount: z.string().trim().min(1).max(30),
  note: z.string().trim().max(140).default(""),
  idempotencyKey: z.string().uuid().optional(),
});

/**
 * "Pay" in a two-person chat. The server works out who the other person is, so the
 * money can only go to the chat partner. It is the same payment as wallet Send
 * (same fee, same review step); once confirmed, a line is added to the chat.
 */
export const POST = route(async (req: NextRequest, { params }: Ctx) => {
  const { id } = await params;
  const c = await requireUser(req);
  const from = requireWallet(c);
  await rateLimit(`pay:${c.profile.id}`, 20, 60);
  const b = await body(req, Body);

  const members = must(await db().from("conversation_members").select("profile_id").eq("conversation_id", id)) as { profile_id: string }[];
  if (!members.some((m) => m.profile_id === c.profile.id)) throw forbidden();
  const conversation = must(await db().from("conversations").select("kind").eq("id", id).maybeSingle()) as { kind: string } | null;
  if (!conversation) throw notFound("Conversation not found.");
  if (conversation.kind !== "dm") throw bad("Use the job's funded escrow for job payments.");
  const others = members.filter((m) => m.profile_id !== c.profile.id);
  if (others.length !== 1) throw bad("Paying works in one-to-one chats.");

  const { data: who } = await db().from("profiles").select("username").eq("id", others[0].profile_id).single();
  const username = (who as { username: string | null } | null)?.username;
  if (!username) throw bad("This person has no username yet.");

  return ok(
    await preparePayment(c, from, {
      to: `@${username}`,
      asset: b.asset,
      amount: b.amount,
      idempotencyKey: b.idempotencyKey,
      payload: { conversationId: id, chatPay: "1", chatNote: b.note },
      title: `Pay @${username}`,
    }),
  );
});
