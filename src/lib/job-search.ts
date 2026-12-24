import { categoryLabels, levelLabel, skillLabels } from "./job-details";

/** What the job search looks at. The same fields the Jobs list shows, plus the job's level, categories and skills. */
export type SearchableJob = {
  id: string; title: string; role?: string | null; asset?: string | null;
  level?: string | null; categories?: string[] | null; skills?: string[] | null;
  client?: { username?: string | null; display_name?: string | null } | null;
};

const plain = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");

/** Everything about a job that a search word can match, as one lower-case line. */
export function jobHaystack(j: SearchableJob): string {
  return plain([
    j.title, j.role, j.asset, j.client?.username && `@${j.client.username}`, j.client?.display_name,
    levelLabel(j.level), ...categoryLabels(j.categories ?? []), ...skillLabels(j.skills ?? []),
  ].filter(Boolean).join(" \n "));
}

/**
 * Jobs that match what was typed. Every word typed must appear somewhere in the job
 * (title, role, who posted it, level, categories or skills), in any order.
 * Jobs whose title matches come first; otherwise the order given is kept.
 */
export function searchJobs<T extends SearchableJob>(jobs: readonly T[], typed: string): T[] {
  const words = plain(typed).split(/\s+/).filter(Boolean).slice(0, 8);
  if (!words.length) return [...jobs];
  const hits = jobs.filter((j) => { const hay = jobHaystack(j); return words.every((w) => hay.includes(w)); });
  const inTitle = (j: T) => words.every((w) => plain(j.title).includes(w));
  return [...hits.filter(inTitle), ...hits.filter((j) => !inTitle(j))];
}
