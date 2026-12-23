import { NextRequest } from "next/server";
import { z } from "zod";
import { optionalUser, requireUser } from "@/lib/server/auth";
import { bad, body, ok, rateLimit, route } from "@/lib/server/http";
import { db, must, PUBLIC_PROFILE_FIELDS } from "@/lib/server/supabase";
import { twConfig } from "@/lib/server/trustless";
import { CategoriesSchema, deadlineProblem, detailColumns, LevelSchema, PositionsSchema, SkillsSchema } from "@/lib/job-details";
import { fromStroops, toStroops } from "@/lib/stellar/amount";

export const GET = route(async (req: NextRequest) => {
  const scope = req.nextUrl.searchParams.get("scope") ?? "open";
  const viewer = await optionalUser(req);
  let q = db().from("jobs").select(`*, client:profiles!jobs_client_id_fkey(${PUBLIC_PROFILE_FIELDS}), freelancer:profiles!jobs_freelancer_id_fkey(${PUBLIC_PROFILE_FIELDS})`).order("created_at", { ascending: false }).limit(50);
  if (scope === "mine") {
    if (!viewer) return ok([]);
    // "My jobs" also lists jobs I applied to or was offered, so an offer is easy to find and answer.
    const me = viewer.profile.id;
    const [offers, applied] = await Promise.all([
      db().from("job_offers").select("job_id").eq("freelancer_id", me).eq("status", "pending"),
      db().from("applications").select("job_id").eq("freelancer_id", me).in("status", ["pending", "shortlisted"]),
    ]);
    const extra = [...new Set([...(offers.data ?? []), ...(applied.data ?? [])].map((r) => (r as { job_id: string }).job_id))].filter((x) => /^[0-9a-f-]{36}$/.test(x));
    q = q.or(`client_id.eq.${me},freelancer_id.eq.${me}${extra.length ? `,id.in.(${extra.join(",")})` : ""}`);
  } else {
    q = q.eq("status", "DRAFT");
  }
  return ok(must(await q));
});

const Body = z.object({
  title: z.string().trim().min(4).max(120),
  description: z.string().trim().min(10).max(5000),
  role: z.string().trim().max(60).optional(),
  budget: z.string(),
  asset: z.enum(["XLM", "USDC"]),
  deadline: z.string().datetime(),
  // Optional details shown under the title.
  level: LevelSchema.optional(),
  categories: CategoriesSchema.optional(),
  skills: SkillsSchema.optional(),
  positions: PositionsSchema.optional(),
  // Present for a milestone job: each part has its own amount and is paid on its own.
  milestones: z.array(z.object({ description: z.string().trim().min(3, "Describe each milestone.").max(200), amount: z.string().trim().max(24) })).min(2, "Add at least two milestones.").max(10).optional(),
});

export const POST = route(async (req: NextRequest) => {
  const c = await requireUser(req);
  await rateLimit(`job:${c.profile.id}`, 10, 3600);
  const b = await body(req, Body);
  if (!c.profile.username) throw bad("Pick a username first.");
  if (toStroops(b.budget) <= 0n) throw bad("Budget must be positive.");
  const late = deadlineProblem(b.deadline);
  if (late) throw bad(late);
  // Only the details that were filled in are written, so a job without them saves exactly as before.
  const details = detailColumns({
    ...(b.level ? { level: b.level } : {}),
    ...(b.categories?.length ? { categories: b.categories } : {}),
    ...(b.skills?.length ? { skills: b.skills } : {}),
    ...(b.positions ? { positions: b.positions as { unit: "positions" | "openings" | "slots"; count: number | null } } : {}),
  });
  if (!b.milestones) {
    const job = must(await db().from("jobs").insert({ client_id: c.profile.id, title: b.title, description: b.description, role: b.role ?? null, budget: b.budget, asset: b.asset, deadline: b.deadline, ...details }).select("*").single());
    return ok(job);
  }
  // Milestone job: held by a Trustless Work escrow, in USDC or XLM, and the budget is the sum of the parts.
  if (!twConfig()) throw bad("Milestone payments are not switched on yet. Post it as a single payment instead.");
  const parts = b.milestones.map((m) => toStroops(m.amount));
  if (parts.some((p) => p <= 0n)) throw bad("Every milestone needs an amount above zero.");
  const total = parts.reduce((n, p) => n + p, 0n);
  const job = must(
    await db().from("jobs").insert({ client_id: c.profile.id, title: b.title, description: b.description, role: b.role ?? null, budget: fromStroops(total), asset: b.asset, deadline: b.deadline, escrow_provider: "trustless_work", ...details }).select("*").single(),
  ) as { id: string };
  const { error } = await db().from("job_milestones").insert(b.milestones.map((m, i) => ({ job_id: job.id, idx: i, description: m.description, amount: fromStroops(parts[i]) })));
  if (error) {
    await db().from("jobs").delete().eq("id", job.id);
    throw bad("Could not save the milestones. Nothing was posted. Try again.");
  }
  return ok(job);
});
