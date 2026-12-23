"use client";

import { Check } from "lucide-react";
import {
  categoryLabels, JOB_CATEGORIES, JOB_LEVELS, JOB_SKILLS, type JobDetails, levelLabel, MAX_CATEGORIES, MAX_POSITIONS, MAX_SKILLS,
  POSITION_UNITS, type PositionUnit, positionsLabel, skillLabels,
} from "@/lib/job-details";

/** What the form holds while the person is typing. The number stays text until it is saved. */
export type DetailsDraft = { level: string | null; categories: string[]; skills: string[]; unit: PositionUnit; count: string; unlimited: boolean };
export const EMPTY_DRAFT: DetailsDraft = { level: null, categories: [], skills: [], unit: "positions", count: "", unlimited: false };

export function draftFrom(d: JobDetails): DetailsDraft {
  return { level: d.level, categories: d.categories, skills: d.skills, unit: d.positions?.unit ?? "positions", count: d.positions?.count ? String(d.positions.count) : "", unlimited: !!d.positions && d.positions.count === null };
}

/** The problem with the number typed, or null. An empty number simply means "not shown". */
export function countProblem(draft: DetailsDraft): string | null {
  if (draft.unlimited || draft.count.trim() === "") return null;
  const n = Number(draft.count);
  if (!Number.isInteger(n) || n < 1) return "Enter a whole number, 1 or more.";
  if (n > MAX_POSITIONS) return `Enter ${MAX_POSITIONS.toLocaleString("en-US")} or fewer.`;
  return null;
}

export function detailsFrom(draft: DetailsDraft): JobDetails {
  const positions = draft.unlimited ? { unit: draft.unit, count: null } : draft.count.trim() !== "" && !countProblem(draft) ? { unit: draft.unit, count: Number(draft.count) } : null;
  return { level: draft.level, categories: draft.categories, skills: draft.skills, positions };
}

const chip = (on: boolean) =>
  `inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
    on ? "border-cobalt bg-cobalt-soft text-cobalt-deep" : "border-line bg-white text-ink hover:bg-cloud"
  }`;

function Picker({ id, legend, hint, items, picked, max, onToggle }: { id: string; legend: string; hint: string; items: readonly { key: string; label: string }[]; picked: string[]; max: number; onToggle: (key: string) => void }) {
  const full = picked.length >= max;
  return (
    <fieldset>
      <legend className="label">
        {legend} <span className="ml-1.5 text-sm font-normal text-slate" aria-live="polite">{picked.length} of {max} picked</span>
      </legend>
      <div className="flex flex-wrap gap-2">
        {items.map((it) => {
          const on = picked.includes(it.key);
          return (
            <button key={it.key} type="button" aria-pressed={on} disabled={!on && full} onClick={() => onToggle(it.key)} className={chip(on)} data-pick={`${id}:${it.key}`}>
              {on && <Check size={15} aria-hidden />}{it.label}
            </button>
          );
        })}
      </div>
      <p className="hint">{hint}</p>
    </fieldset>
  );
}

/** Level, categories, skills and number of positions. Used when posting a job and when editing one. */
export function JobDetailsFields({ value, onChange }: { value: DetailsDraft; onChange: (next: DetailsDraft) => void }) {
  const toggle = (field: "categories" | "skills", max: number) => (key: string) => {
    const cur = value[field];
    const next = cur.includes(key) ? cur.filter((k) => k !== key) : cur.length < max ? [...cur, key] : cur;
    onChange({ ...value, [field]: next });
  };
  const problem = countProblem(value);
  const preview = positionsLabel(detailsFrom(value).positions?.unit, detailsFrom(value).positions?.count);
  return (
    <div className="space-y-5 rounded-2xl border border-line bg-cloud/50 p-4">
      <fieldset>
        <legend className="label">Job level</legend>
        <div className="flex flex-wrap gap-2">
          {JOB_LEVELS.map((l) => {
            const on = value.level === l.key;
            return <button key={l.key} type="button" aria-pressed={on} onClick={() => onChange({ ...value, level: on ? null : l.key })} className={chip(on)} data-pick={`level:${l.key}`}>{on && <Check size={15} aria-hidden />}{l.label}</button>;
          })}
        </div>
        <p className="hint">Pick one. Tap it again to clear it.</p>
      </fieldset>

      <Picker id="category" legend="Job categories" hint={`Pick up to ${MAX_CATEGORIES}.`} items={JOB_CATEGORIES} picked={value.categories} max={MAX_CATEGORIES} onToggle={toggle("categories", MAX_CATEGORIES)} />
      <Picker id="skill" legend="Job tags and skills" hint={`Pick up to ${MAX_SKILLS}.`} items={JOB_SKILLS} picked={value.skills} max={MAX_SKILLS} onToggle={toggle("skills", MAX_SKILLS)} />

      <fieldset>
        <legend className="label">Available positions</legend>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="w-28">
            <label className="sr-only" htmlFor="pos-n">Number</label>
            <input id="pos-n" className="field tabular" inputMode="numeric" placeholder="e.g. 2" value={value.unlimited ? "" : value.count} disabled={value.unlimited} aria-invalid={!!problem} aria-describedby="pos-help"
              onChange={(e) => onChange({ ...value, count: e.target.value.replace(/[^0-9]/g, "").slice(0, 7) })} />
          </div>
          <div role="radiogroup" aria-label="Called" className="inline-grid grid-cols-3 gap-1 rounded-full bg-cloud p-1">
            {POSITION_UNITS.map((u) => (
              <label key={u.key} className={`min-h-10 cursor-pointer rounded-full px-3.5 text-center text-sm font-semibold leading-10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-cobalt ${value.unit === u.key ? "bg-white text-ink shadow-sm ring-1 ring-line" : "text-slate hover:text-ink"}`}>
                <input type="radio" name="pos-unit" value={u.key} checked={value.unit === u.key} onChange={() => onChange({ ...value, unit: u.key })} className="sr-only" />
                {u.many}
              </label>
            ))}
          </div>
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
            <input type="checkbox" className="size-5 accent-[var(--color-cobalt)]" checked={value.unlimited} onChange={(e) => onChange({ ...value, unlimited: e.target.checked })} />
            Unlimited
          </label>
        </div>
        <p id="pos-help" className={`hint ${problem ? "text-danger" : ""}`} role={problem ? "alert" : undefined}>
          {problem ?? (preview ? <>Shows as <b className="text-ink">{preview}</b>. Each job is paid to one person for now, so post again for the next one.</> : "Leave the number empty to leave this out.")}
        </p>
      </fieldset>
    </div>
  );
}

/** Level, positions, categories and skills, shown under a job's title. Renders nothing when none are set. */
export function JobBadges({ details, className = "" }: { details: JobDetails; className?: string }) {
  const level = levelLabel(details.level);
  const positions = positionsLabel(details.positions?.unit, details.positions?.count);
  const categories = categoryLabels(details.categories);
  const skills = skillLabels(details.skills);
  if (!level && !positions && !categories.length && !skills.length) return null;
  const pill = "inline-flex min-h-7 items-center rounded-full px-2.5 text-[13px] font-semibold";
  return (
    <div className={`space-y-2 ${className}`} data-job-badges>
      {(level || positions) && (
        <ul aria-label="Level and positions" className="flex flex-wrap gap-1.5">
          {level && <li className={`${pill} bg-ink text-white`}><span className="sr-only">Level: </span>{level}</li>}
          {positions && <li className={`${pill} bg-mint-soft text-mint-deep`}>{positions}</li>}
        </ul>
      )}
      {categories.length > 0 && (
        <ul aria-label="Categories" className="flex flex-wrap gap-1.5">
          {categories.map((c) => <li key={c} className={`${pill} bg-cobalt-soft text-cobalt-deep`}>{c}</li>)}
        </ul>
      )}
      {skills.length > 0 && (
        <ul aria-label="Tags and skills" className="flex flex-wrap gap-1.5">
          {skills.map((s) => <li key={s} className={`${pill} border border-line bg-white text-ink`}>{s}</li>)}
        </ul>
      )}
    </div>
  );
}
