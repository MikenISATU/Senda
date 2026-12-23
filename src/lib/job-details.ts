import { z } from "zod";

/**
 * The extra details on a job: level, categories, skills and how many people are wanted.
 * The lists are Senda's own. Each entry is stored by a short key, so a label can be
 * reworded later without touching saved jobs.
 */

const key = (label: string) => label.toLowerCase().replace(/&/g, " ").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
const list = <T extends string>(labels: readonly T[]) => labels.map((label) => ({ key: key(label), label }));

export const JOB_LEVELS = list(["Zero-Knowledge", "Entry Level", "Beginner", "Professional", "Expert"] as const);

export const JOB_CATEGORIES = list([
  "AI Jobs", "Quantum-Proof Jobs", "DePIN Jobs", "Web3 Hackathons & Competitions", "Robotics", "Human-Centric Jobs", "Hybrid Jobs",
  "Work from Home", "IT Jobs", "SMM", "Content Creation", "Web3 & Blockchain", "Creative & Design", "Marketing & Growth",
  "Cybersecurity Jobs", "Data & Analytics", "Automation Jobs", "Education & Research", "Virtual & Digital Jobs", "Freelance & Gig Jobs",
  "Internships & Apprenticeships",
] as const);

export const JOB_SKILLS = list([
  "Developers", "Programmers", "Software Engineers", "Web Developers", "Blockchain Developers", "Smart Contract Developers", "AI Engineers",
  "Robotics Engineers", "IT Support Specialists", "QA Testers", "Beta Testers", "Graphic Designers", "Video Editors", "Meme Creators",
  "Content Creators", "AI Artists", "UI/UX Designers", "Motion Graphics Artists", "Copywriters", "Technical Writers", "Social Media Managers",
  "Community Managers", "Digital Marketers", "SEO Specialists", "Growth Hackers", "Brand Ambassadors", "Community Moderators",
  "Partnership Managers", "Business Development", "AI Specialists", "Prompt Engineers", "AI Automation Specialists",
  "Quantum Computing Researchers", "Cybersecurity Specialists", "Post-Quantum Cryptography Developers", "Robotics Specialists",
] as const);

/** A job can carry several categories and skills, but few enough that they still say something. */
export const MAX_CATEGORIES = 5;
export const MAX_SKILLS = 10;

export const POSITION_UNITS = [
  { key: "positions", one: "Position", many: "Positions" },
  { key: "openings", one: "Opening", many: "Openings" },
  { key: "slots", one: "Slot", many: "Slots" },
] as const;
export type PositionUnit = (typeof POSITION_UNITS)[number]["key"];
export const MAX_POSITIONS = 100_000;

/** How many people are wanted. `count: null` means unlimited. */
export type Positions = { unit: PositionUnit; count: number | null };

export type JobDetails = { level: string | null; categories: string[]; skills: string[]; positions: Positions | null };
export const NO_DETAILS: JobDetails = { level: null, categories: [], skills: [], positions: null };

const keysOf = (items: readonly { key: string }[]) => items.map((i) => i.key) as [string, ...string[]];
const unique = (max: number, what: string) => (v: string[], ctx: z.RefinementCtx) => {
  if (new Set(v).size !== v.length) ctx.addIssue({ code: "custom", message: `The same ${what} is listed twice.` });
  if (v.length > max) ctx.addIssue({ code: "custom", message: `Pick up to ${max} ${what === "category" ? "categories" : "skills"}.` });
};

export const LevelSchema = z.enum(keysOf(JOB_LEVELS));
export const CategoriesSchema = z.array(z.enum(keysOf(JOB_CATEGORIES))).superRefine(unique(MAX_CATEGORIES, "category"));
export const SkillsSchema = z.array(z.enum(keysOf(JOB_SKILLS))).superRefine(unique(MAX_SKILLS, "skill"));
export const PositionsSchema = z.object({
  unit: z.enum(keysOf(POSITION_UNITS)),
  count: z.number().int().min(1, "Enter at least 1.").max(MAX_POSITIONS, `Enter ${MAX_POSITIONS.toLocaleString("en-US")} or fewer.`).nullable(),
});

const labelIn = (items: readonly { key: string; label: string }[], k: string | null | undefined) => items.find((i) => i.key === k)?.label ?? null;
export const levelLabel = (k: string | null | undefined) => labelIn(JOB_LEVELS, k);
/** Labels for saved keys, in the list's own order. A key that is no longer in the list is left out. */
export const categoryLabels = (keys: readonly string[] | null | undefined) => JOB_CATEGORIES.filter((c) => keys?.includes(c.key)).map((c) => c.label);
export const skillLabels = (keys: readonly string[] | null | undefined) => JOB_SKILLS.filter((c) => keys?.includes(c.key)).map((c) => c.label);

/** "2 Positions Available", "1 Opening Available", "100 Slots Available", "Unlimited Positions". Null when nothing was set. */
export function positionsLabel(unit: string | null | undefined, count: number | null | undefined): string | null {
  const u = POSITION_UNITS.find((p) => p.key === unit);
  if (!u) return null;
  if (count === null || count === undefined) return `Unlimited ${u.many}`;
  if (!Number.isInteger(count) || count < 1) return null;
  return `${count.toLocaleString("en-US")} ${count === 1 ? u.one : u.many} Available`;
}

/** The database columns for a set of details. */
export function detailColumns(d: Partial<JobDetails>) {
  const out: Record<string, unknown> = {};
  if (d.level !== undefined) out.level = d.level;
  if (d.categories !== undefined) out.categories = d.categories;
  if (d.skills !== undefined) out.skills = d.skills;
  if (d.positions !== undefined) {
    out.positions_unit = d.positions?.unit ?? null;
    out.positions_count = d.positions?.count ?? null;
  }
  return out;
}

/** The details saved on a job row. */
export function detailsOf(job: { level?: string | null; categories?: string[] | null; skills?: string[] | null; positions_unit?: string | null; positions_count?: number | null }): JobDetails {
  const unit = POSITION_UNITS.find((p) => p.key === job.positions_unit)?.key ?? null;
  return {
    level: levelLabel(job.level) ? job.level! : null,
    categories: JOB_CATEGORIES.filter((c) => job.categories?.includes(c.key)).map((c) => c.key),
    skills: JOB_SKILLS.filter((c) => job.skills?.includes(c.key)).map((c) => c.key),
    positions: unit ? { unit, count: job.positions_count ?? null } : null,
  };
}

/**
 * A job can be edited or rescheduled only while it is open for applications.
 * After an offer is sent the offer carries the agreed amount and deadline, and once the
 * payment is locked the deadline lives in the escrow contract, which nobody can change.
 * Returns why it cannot be changed, or null when it can.
 */
export function editBlock(job: { status: string; client_id: string }, callerId: string): string | null {
  if (job.client_id !== callerId) return "Only the person who posted this job can change it.";
  if (job.status !== "DRAFT") return "This job can only be changed while it is open for applications.";
  return null;
}

/** A deadline must be at least an hour away and within a year. Returns the problem, or null. */
export function deadlineProblem(iso: string, now = Date.now()): string | null {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "Enter a valid date and time.";
  if (t < now + 3_600_000) return "Deadline must be at least 1 hour away.";
  if (t > now + 365 * 86_400_000) return "Deadline must be within a year.";
  return null;
}
