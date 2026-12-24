import { describe, expect, it } from "vitest";
import {
  CategoriesSchema, categoryLabels, deadlineProblem, detailColumns, detailsOf, editBlock, JOB_CATEGORIES, JOB_LEVELS, JOB_SKILLS, LevelSchema,
  levelLabel, MAX_CATEGORIES, MAX_SKILLS, PositionsSchema, positionsLabel, skillLabels, SkillsSchema,
} from "@/lib/job-details";

describe("job details: the lists", () => {
  it("holds the lists from the Week 1 update, in order", () => {
    expect(JOB_LEVELS.map((l) => l.label)).toEqual(["Zero-Knowledge", "Entry Level", "Beginner", "Professional", "Expert"]);
    expect(JOB_CATEGORIES).toHaveLength(21);
    expect(JOB_CATEGORIES[0].label).toBe("AI Jobs");
    expect(JOB_CATEGORIES.at(-1)!.label).toBe("Internships & Apprenticeships");
    expect(JOB_CATEGORIES.map((c) => c.label)).toEqual(expect.arrayContaining(["Quantum-Proof Jobs", "DePIN Jobs", "Web3 Hackathons & Competitions", "SMM", "Web3 & Blockchain", "Freelance & Gig Jobs"]));
    expect(JOB_SKILLS).toHaveLength(36);
    expect(JOB_SKILLS[0].label).toBe("Developers");
    expect(JOB_SKILLS.at(-1)!.label).toBe("Robotics Specialists");
    expect(JOB_SKILLS.map((c) => c.label)).toEqual(expect.arrayContaining(["UI/UX Designers", "Post-Quantum Cryptography Developers", "Meme Creators", "Prompt Engineers"]));
  });

  it("stores each entry under a short key that is unique and matches the database rule", () => {
    for (const items of [JOB_LEVELS, JOB_CATEGORIES, JOB_SKILLS]) {
      const keys = items.map((i) => i.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const k of keys) expect(k).toMatch(/^[a-z0-9]+(_[a-z0-9]+)*$/);
    }
    // The migration's level check lists exactly these.
    expect(JOB_LEVELS.map((l) => l.key)).toEqual(["zero_knowledge", "entry_level", "beginner", "professional", "expert"]);
    expect(JOB_CATEGORIES.find((c) => c.label === "Web3 & Blockchain")!.key).toBe("web3_blockchain");
    expect(JOB_SKILLS.find((c) => c.label === "UI/UX Designers")!.key).toBe("ui_ux_designers");
  });
});

describe("job details: what is accepted", () => {
  it("takes one known level only", () => {
    expect(LevelSchema.safeParse("expert").success).toBe(true);
    for (const bad of ["Expert", "guru", "", null, ["expert"]]) expect(LevelSchema.safeParse(bad).success).toBe(false);
  });

  it("takes several categories and skills, but not unknown ones, repeats, or too many", () => {
    const cats = JOB_CATEGORIES.map((c) => c.key), skills = JOB_SKILLS.map((c) => c.key);
    expect(CategoriesSchema.safeParse([]).success).toBe(true);
    expect(CategoriesSchema.safeParse(cats.slice(0, MAX_CATEGORIES)).success).toBe(true);
    expect(CategoriesSchema.safeParse(cats.slice(0, MAX_CATEGORIES + 1)).success).toBe(false);
    expect(CategoriesSchema.safeParse([cats[0], cats[0]]).success).toBe(false);
    expect(CategoriesSchema.safeParse(["AI Jobs"]).success).toBe(false);
    expect(CategoriesSchema.safeParse(["<script>"]).success).toBe(false);
    expect(SkillsSchema.safeParse(skills.slice(0, MAX_SKILLS)).success).toBe(true);
    expect(SkillsSchema.safeParse(skills.slice(0, MAX_SKILLS + 1)).success).toBe(false);
    expect(SkillsSchema.safeParse([cats[0]]).success).toBe(false);
  });

  it("takes a number of positions from 1 to 100,000, or unlimited", () => {
    expect(PositionsSchema.safeParse({ unit: "positions", count: 2 }).success).toBe(true);
    expect(PositionsSchema.safeParse({ unit: "slots", count: 100000 }).success).toBe(true);
    expect(PositionsSchema.safeParse({ unit: "openings", count: null }).success).toBe(true);
    for (const bad of [{ unit: "positions", count: 0 }, { unit: "positions", count: -3 }, { unit: "positions", count: 2.5 }, { unit: "positions", count: 100001 }, { unit: "seats", count: 2 }, { unit: "positions", count: "2" }, { count: 2 }])
      expect(PositionsSchema.safeParse(bad).success).toBe(false);
  });
});

describe("job details: how they are shown", () => {
  it("writes the positions line as in the examples", () => {
    expect(positionsLabel("positions", 2)).toBe("2 Positions Available");
    expect(positionsLabel("openings", 5)).toBe("5 Openings Available");
    expect(positionsLabel("slots", 100)).toBe("100 Slots Available");
    expect(positionsLabel("positions", null)).toBe("Unlimited Positions");
    expect(positionsLabel("slots", null)).toBe("Unlimited Slots");
    expect(positionsLabel("openings", 1)).toBe("1 Opening Available");
    expect(positionsLabel("slots", 2500)).toBe("2,500 Slots Available");
    // Nothing set, or something odd in the database: show nothing.
    expect(positionsLabel(null, null)).toBeNull();
    expect(positionsLabel(undefined, 3)).toBeNull();
    expect(positionsLabel("seats", 3)).toBeNull();
    expect(positionsLabel("positions", 0)).toBeNull();
  });

  it("turns saved keys back into labels, in list order, skipping anything unknown", () => {
    expect(levelLabel("entry_level")).toBe("Entry Level");
    expect(levelLabel("guru")).toBeNull();
    expect(levelLabel(null)).toBeNull();
    expect(categoryLabels(["smm", "ai_jobs", "gone"])).toEqual(["AI Jobs", "SMM"]);
    expect(skillLabels(["meme_creators", "developers"])).toEqual(["Developers", "Meme Creators"]);
    expect(categoryLabels(null)).toEqual([]);
  });

  it("reads an old job, with none of the new columns, as having no details", () => {
    expect(detailsOf({})).toEqual({ level: null, categories: [], skills: [], positions: null });
    expect(detailsOf({ level: "expert", categories: ["ai_jobs", "x"], skills: null, positions_unit: "slots", positions_count: null }))
      .toEqual({ level: "expert", categories: ["ai_jobs"], skills: [], positions: { unit: "slots", count: null } });
    expect(detailsOf({ positions_unit: "seats", positions_count: 3 }).positions).toBeNull();
  });

  it("writes only the columns that were given", () => {
    expect(detailColumns({})).toEqual({});
    expect(detailColumns({ level: "expert" })).toEqual({ level: "expert" });
    expect(detailColumns({ positions: { unit: "openings", count: 5 } })).toEqual({ positions_unit: "openings", positions_count: 5 });
    expect(detailColumns({ positions: { unit: "slots", count: null } })).toEqual({ positions_unit: "slots", positions_count: null });
    // Clearing them on an edit.
    expect(detailColumns({ level: null, categories: [], skills: [], positions: null })).toEqual({ level: null, categories: [], skills: [], positions_unit: null, positions_count: null });
  });
});

describe("editing and rescheduling a job", () => {
  const me = "client-1";
  it("is for the client only, and only while the job is open", () => {
    expect(editBlock({ status: "DRAFT", client_id: me }, me)).toBeNull();
    expect(editBlock({ status: "DRAFT", client_id: me }, "someone-else")).toMatch(/Only the person who posted/);
    for (const status of ["OFFERED", "ACCEPTED", "AWAITING_FUNDING", "FUNDED", "IN_PROGRESS", "PROOF_SUBMITTED", "REVISION_REQUESTED", "APPROVED", "DISPUTED", "PAID", "REFUNDED", "RESOLVED", "CANCELLED"])
      expect(editBlock({ status, client_id: me }, me)).toMatch(/only be changed while it is open/);
  });

  it("keeps a deadline between one hour and one year away", () => {
    const now = Date.UTC(2026, 11, 23, 0, 0, 0);
    const at = (ms: number) => new Date(now + ms).toISOString();
    expect(deadlineProblem(at(2 * 3_600_000), now)).toBeNull();
    expect(deadlineProblem(at(364 * 86_400_000), now)).toBeNull();
    expect(deadlineProblem(at(30 * 60_000), now)).toMatch(/at least 1 hour/);
    expect(deadlineProblem(at(-86_400_000), now)).toMatch(/at least 1 hour/);
    expect(deadlineProblem(at(366 * 86_400_000), now)).toMatch(/within a year/);
    expect(deadlineProblem("not a date", now)).toMatch(/valid date/);
  });
});

import { jobHaystack, searchJobs } from "@/lib/job-search";
import { walletTotal } from "@/lib/prices";

describe("job search", () => {
  const jobs = [
    { id: "1", title: "Now Hiring: Community Growth Ambassadors", role: "Social Media Management", asset: "USDC", level: "entry_level", categories: ["smm", "content_creation"], skills: ["community_managers"], client: { username: "web3iloilo", display_name: "Web3 Iloilo" } },
    { id: "2", title: "Looking for Creative Meme Makers", role: "Content Creators", asset: "USDC", level: null, categories: [], skills: ["meme_creators"], client: { username: "web3iloilo", display_name: "Web3 Iloilo" } },
    { id: "3", title: "Beta App Testers", role: "Developers, Testers", asset: "XLM", level: "beginner", categories: ["it_jobs"], skills: ["beta_testers", "qa_testers"], client: { username: "miken", display_name: null } },
  ];
  const ids = (typed: string) => searchJobs(jobs, typed).map((j) => j.id);

  it("returns every job, in the order given, when nothing is typed", () => {
    expect(ids("")).toEqual(["1", "2", "3"]);
    expect(ids("   ")).toEqual(["1", "2", "3"]);
  });
  it("matches the title, role, poster, level, categories and skills, whatever the letter case", () => {
    expect(ids("meme")).toEqual(["2"]);
    expect(ids("SOCIAL media")).toEqual(["1"]);
    expect(ids("@miken")).toEqual(["3"]);
    expect(ids("entry level")).toEqual(["1"]);
    expect(ids("IT Jobs")).toEqual(["3"]);
    expect(ids("qa testers")).toEqual(["3"]);
    expect(ids("xlm")).toEqual(["3"]);
  });
  it("needs every word typed, in any order", () => {
    expect(ids("ambassadors growth")).toEqual(["1"]);
    expect(ids("growth robots")).toEqual([]);
  });
  it("puts jobs whose title matches before jobs that match elsewhere", () => {
    // "content" is in job 1's category and job 2's role, and in neither title; "testers" is in job 3's title.
    expect(ids("web3iloilo")).toEqual(["1", "2"]);
    expect(searchJobs([jobs[1], jobs[2], { ...jobs[0], title: "Creative lead" }], "creative").map((j) => j.id)).toEqual(["2", "1"]);
  });
  it("copes with jobs that have no details", () => {
    expect(jobHaystack({ id: "9", title: "Plain job" })).toBe("plain job");
    expect(searchJobs([{ id: "9", title: "Plain job" }], "plain")).toHaveLength(1);
  });
});

describe("wallet total", () => {
  const sheet = { source: "Reflector" as const, updatedAt: "2026-12-24T00:00:00Z", stale: false, usd: { XLM: "0.1145", USDC: "1" }, fiat: { EUR: "1.08" } };
  it("adds dollars and XLM at the market price, the way the Wallet page does", () => {
    // The case from the report: 5.48 USDC and 10,040.28 XLM is about $1,155, not $5.47.
    expect(walletTotal(sheet, { xlm: "10040.28", usdc: "5.48" })).toBeCloseTo(5.48 + 10040.28 * 0.1145, 6);
    expect(walletTotal(sheet, { xlm: "0", usdc: null })).toBe(0);
    expect(walletTotal(sheet, { xlm: "10", usdc: "5" }, "EUR")).toBeCloseTo((5 + 10 * 0.1145) / 1.08, 6);
  });
  it("is null until both the balances and a fresh price are known, so no partial total is shown", () => {
    expect(walletTotal(sheet, null)).toBeNull();
    expect(walletTotal(undefined, { xlm: "10", usdc: "5" })).toBeNull();
    expect(walletTotal({ ...sheet, stale: true }, { xlm: "10", usdc: "5" })).toBeNull();
    expect(walletTotal({ ...sheet, usd: { USDC: "1" } }, { xlm: "10", usdc: "5" })).toBeNull();
  });
});
