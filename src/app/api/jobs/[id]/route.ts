import { NextRequest } from "next/server";
import { z } from "zod";
import { optionalUser, requireUser } from "@/lib/server/auth";
import { readOnchainJob, syncEscrow } from "@/lib/server/escrow";
import { CategoriesSchema, deadlineProblem, detailColumns, editBlock, LevelSchema, PositionsSchema, SkillsSchema } from "@/lib/job-details";
import { bad, body, forbidden, ok, rateLimit, route } from "@/lib/server/http";
import { loadJob, notify, roleIn } from "@/lib/server/jobs";
import { toStroops } from "@/lib/stellar/amount";
import { db, must, PUBLIC_PROFILE_FIELDS } from "@/lib/server/supabase";
import { heldInEscrow, loadMilestones, loadTwEscrow, syncMilestoneJob, twConfig } from "@/lib/server/trustless";

type Ctx = { params: Promise<{ id: string }> };
const PRIVATE = new Set(["OFFERED", "ACCEPTED", "AWAITING_FUNDING", "FUNDED", "IN_PROGRESS", "PROOF_SUBMITTED", "REVISION_REQUESTED", "APPROVED", "DISPUTED", "PAID", "REFUNDED", "RESOLVED"]);

export const GET = route(async (req: NextRequest, { params }: Ctx) => {
  const { id } = await params;
  const viewer = await optionalUser(req);
  let job = await loadJob(id);
  const role = viewer ? roleIn(job, viewer) : "viewer";
  // Someone holding a pending offer is part of the job already. They only become "the freelancer" once they accept,
  // so without this they could not open the job to read the offer and answer it.
  const offered = viewer && role === "viewer" && job.status === "OFFERED"
    ? !!(await db().from("job_offers").select("id").eq("job_id", id).eq("freelancer_id", viewer.profile.id).eq("status", "pending").limit(1).maybeSingle()).data
    : false;
  if ((PRIVATE.has(job.status) || job.status === "CANCELLED") && role === "viewer" && !offered) throw forbidden("This job is private to its participants.");
  // A mediator only sees non-open jobs while they are disputed.
  if (role === "mediator" && job.status !== "DISPUTED" && job.status !== "DRAFT") throw forbidden("This job is private to its participants.");
  let escrow = (await db().from("escrows").select("*").eq("job_id", id).maybeSingle()).data as Record<string, unknown> | null;
  // Refresh from chain if funded and the cache is older than 20s.
  if (escrow && (!escrow.last_synced_at || Date.now() - new Date(String(escrow.last_synced_at)).getTime() > 20_000)) {
    await syncEscrow(id).catch(() => null);
    job = await loadJob(id);
    escrow = (await db().from("escrows").select("*").eq("job_id", id).maybeSingle()).data as Record<string, unknown> | null;
  }
  // Milestone jobs: the parts are public with the job; the escrow is for the people in it.
  const byMilestone = (job as { escrow_provider?: string }).escrow_provider === "trustless_work";
  const milestones = byMilestone ? await loadMilestones(id) : [];
  let tw = byMilestone && role !== "viewer" ? await loadTwEscrow(id) : null;
  if (tw?.contract_id && tw.deploy_tx && (!tw.last_synced_at || Date.now() - new Date(tw.last_synced_at).getTime() > 20_000)) {
    await syncMilestoneJob(id).catch(() => null);
    job = await loadJob(id);
    tw = await loadTwEscrow(id);
  }
  const profiles = must(await db().from("profiles").select(PUBLIC_PROFILE_FIELDS).in("id", [job.client_id, job.freelancer_id].filter(Boolean) as string[])) as { id: string }[];
  const applications = role === "client"
    ? must(await db().from("applications").select(`*, freelancer:profiles!applications_freelancer_id_fkey(${PUBLIC_PROFILE_FIELDS})`).eq("job_id", id).order("created_at"))
    : viewer ? must(await db().from("applications").select("*").eq("job_id", id).eq("freelancer_id", viewer.profile.id)) : [];
  const offers = role === "client" || role === "mediator"
    ? must(await db().from("job_offers").select("*").eq("job_id", id).order("created_at", { ascending: false }))
    : viewer ? must(await db().from("job_offers").select("*").eq("job_id", id).eq("freelancer_id", viewer.profile.id).order("created_at", { ascending: false })) : [];
  const conv = role !== "viewer" ? (await db().from("conversations").select("id").eq("job_id", id).maybeSingle()).data : null;
  return ok({
    job,
    role,
    client: profiles.find((p) => p.id === job.client_id) ?? null,
    freelancer: profiles.find((p) => p.id === job.freelancer_id) ?? null,
    applications,
    offers,
    escrow,
    milestones,
    milestoneEscrow: tw ? {
      contractId: tw.contract_id, deployTx: tw.deploy_tx, fundTx: tw.fund_tx, state: tw.state, canResolve: !!viewer?.wallet && viewer.wallet === twConfig()?.resolver,
      // What the escrow holds right now. Normally part of the saved state; read from Stellar directly when there is no saved state yet.
      held: tw.state?.balance ?? (tw.fund_tx ? await heldInEscrow(id, tw.contract_id) : null),
    } : null,
    conversationId: conv?.id ?? null,
    now: Math.floor(Date.now() / 1000),
  });
});

const Patch = z.object({
  title: z.string().trim().min(4).max(120).optional(),
  description: z.string().trim().min(10).max(5000).optional(),
  role: z.string().trim().max(60).nullable().optional(),
  budget: z.string().trim().max(24).optional(),
  deadline: z.string().datetime().optional(),
  level: LevelSchema.nullable().optional(),
  categories: CategoriesSchema.optional(),
  skills: SkillsSchema.optional(),
  positions: PositionsSchema.nullable().optional(),
});

/**
 * The client edits or reschedules a job. Only while it is open for applications:
 * after an offer is sent the offer carries the agreed amount and deadline, and once the
 * payment is locked the deadline is fixed in the escrow contract.
 */
export const PATCH = route(async (req: NextRequest, { params }: Ctx) => {
  const { id } = await params;
  const c = await requireUser(req);
  await rateLimit(`job-edit:${c.profile.id}`, 30, 3600);
  const b = await body(req, Patch);
  const job = await loadJob(id);
  if (job.client_id !== c.profile.id) throw forbidden("Only the person who posted this job can change it.");
  const blocked = editBlock(job, c.profile.id);
  if (blocked) throw bad(blocked);

  const set: Record<string, unknown> = {};
  if (b.title !== undefined) set.title = b.title;
  if (b.description !== undefined) set.description = b.description;
  if (b.role !== undefined) set.role = b.role || null;
  if (b.budget !== undefined) {
    // A milestone job's budget is the total of its parts, so it is not changed on its own.
    if (job.escrow_provider === "trustless_work") throw bad("This job's budget is the total of its milestones. Cancel it and post again to change the amounts.");
    if (toStroops(b.budget) <= 0n) throw bad("Budget must be positive.");
    set.budget = b.budget;
  }
  if (b.deadline !== undefined) {
    const late = deadlineProblem(b.deadline);
    if (late) throw bad(late);
    set.deadline = b.deadline;
  }
  Object.assign(set, detailColumns({
    ...(b.level !== undefined ? { level: b.level } : {}),
    ...(b.categories !== undefined ? { categories: b.categories } : {}),
    ...(b.skills !== undefined ? { skills: b.skills } : {}),
    ...(b.positions !== undefined ? { positions: b.positions as { unit: "positions" | "openings" | "slots"; count: number | null } | null } : {}),
  }));
  if (!Object.keys(set).length) throw bad("Nothing to change.");

  // The status is checked again in the same statement, so an offer sent in the meantime cannot be overwritten.
  const updated = must(await db().from("jobs").update(set).eq("id", id).eq("client_id", c.profile.id).eq("status", "DRAFT").select("*").maybeSingle());
  if (!updated) throw bad("This job can only be changed while it is open for applications.");

  // People who already applied are told when the money or the date changes.
  const moneyOrDate = (b.budget !== undefined && Number(b.budget) !== Number(job.budget)) || (b.deadline !== undefined && new Date(b.deadline).getTime() !== new Date(job.deadline).getTime());
  if (moneyOrDate) {
    const applied = (await db().from("applications").select("freelancer_id").eq("job_id", id).in("status", ["pending", "shortlisted"])).data ?? [];
    const what = b.deadline !== undefined && b.budget === undefined ? "changed the deadline of" : "updated";
    await Promise.all([...new Set(applied.map((a) => (a as { freelancer_id: string }).freelancer_id))].map((to) =>
      notify(to, "job_updated", `@${c.profile.username} ${what} "${(updated as { title: string }).title}". Check the new terms.`, c.profile.id, id).catch(() => null)));
  }
  return ok(updated);
});

/** Client cancels a job that has no funded escrow. */
export const DELETE = route(async (req: NextRequest, { params }: Ctx) => {
  const { id } = await params;
  const c = await requireUser(req);
  const job = await loadJob(id);
  if (job.client_id !== c.profile.id) throw forbidden();
  if (!["DRAFT", "OFFERED", "ACCEPTED", "AWAITING_FUNDING"].includes(job.status)) throw bad("Funded jobs end through the escrow (approve, refund or dispute).");
  const esc = await db().from("escrows").select("fund_tx, escrow_key").eq("job_id", id).maybeSingle();
  if (esc.data?.fund_tx) throw bad("Escrow already funded.");
  const pendingFund = await db().from("tx_intents").select("id").eq("kind", "escrow_fund").in("status", ["prepared", "submitted"]).contains("payload", { jobId: id }).limit(1);
  if (pendingFund.data?.length) throw bad("A funding transaction is still in progress. Check its status first.");
  if (esc.data?.escrow_key && (await readOnchainJob(esc.data.escrow_key).catch(() => null))) throw bad("Escrow is funded on-chain. End it through the escrow.");
  const tw = await loadTwEscrow(id);
  if (tw?.fund_tx) throw bad("The payment is already locked. Milestones end by approval or dispute.");
  const pendingStep = await db().from("tx_intents").select("id").eq("kind", "milestone_escrow").in("status", ["prepared", "submitted"]).contains("payload", { jobId: id }).limit(1);
  if (pendingStep.data?.length) throw bad("An escrow step is still in progress. Check its status first.");
  await db().from("jobs").update({ status: "CANCELLED" }).eq("id", id);
  await db().from("job_offers").update({ status: "withdrawn" }).eq("job_id", id).eq("status", "pending");
  return ok({ status: "CANCELLED" });
});
