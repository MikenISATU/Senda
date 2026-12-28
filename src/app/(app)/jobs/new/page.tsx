"use client";

import { ActionError } from "@/components/ui/Dialogs";
import { Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/app/AppShell";
import { FiatValue } from "@/components/app/FiatValue";
import { countProblem, type DetailsDraft, detailsFrom, EMPTY_DRAFT, JobDetailsFields, PositionsField } from "@/components/app/JobDetails";
import { AutoGrowTextarea } from "@/components/ui/AutoGrowTextarea";
import { useSession } from "@/lib/client/session";

type Part = { description: string; amount: string };
const MAX_PARTS = 10;

export default function NewJob() {
  const { api, config } = useSession();
  const router = useRouter();
  const [f, setF] = useState({ title: "", role: "", description: "", budget: "", asset: "USDC", deadline: "" });
  // "once": one payment through Senda's own escrow. "milestones": paid in parts through a Trustless Work escrow.
  const [mode, setMode] = useState<"once" | "milestones">("once");
  const [parts, setParts] = useState<Part[]>([{ description: "", amount: "" }, { description: "", amount: "" }]);
  const [details, setDetails] = useState<DetailsDraft>(EMPTY_DRAFT);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const setPart = (i: number, k: keyof Part, v: string) => setParts(parts.map((p, n) => (n === i ? { ...p, [k]: v } : p)));
  const byMilestone = mode === "milestones";
  // Start with a deadline a week away, so the field is never blank (a blank date field is easy to miss on phones).
  useEffect(() => {
    const d = new Date(Date.now() + 7 * 86_400_000);
    d.setHours(17, 0, 0, 0);
    const local = new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    setF((cur) => (cur.deadline ? cur : { ...cur, deadline: local }));
  }, []);
  const total = parts.reduce((n, p) => n + (Number(p.amount) > 0 ? Number(p.amount) : 0), 0);
  const totalText = String(Math.round(total * 1e7) / 1e7);

  // One currency for the whole job, whichever way it is paid. It sits right beside the amount it applies to.
  const paidIn = (
    <div role="radiogroup" aria-label="Paid in" data-paid-in className="inline-grid shrink-0 grid-cols-2 gap-1 rounded-full bg-cloud p-1">
      {(["USDC", "XLM"] as const).map((code) => (
        <label key={code} className={`min-h-10 cursor-pointer rounded-full px-5 text-center text-sm font-semibold leading-10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-cobalt ${f.asset === code ? "bg-white text-ink shadow-sm ring-1 ring-line" : "text-slate hover:text-ink"}`}>
          <input type="radio" name="asset" value={code} checked={f.asset === code} onChange={() => setF({ ...f, asset: code })} className="sr-only" />
          {code}
        </label>
      ))}
    </div>
  );

  return (
    <div className="mx-auto w-full max-w-[780px] px-4 md:px-6">
      <PageHeader flush title="Post a job" />
      <form className="sheet space-y-4 p-5" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr(null);
        try {
          const d = detailsFrom(details);
          const base = {
            title: f.title, description: f.description, role: f.role || undefined, deadline: new Date(f.deadline).toISOString(),
            ...(d.level ? { level: d.level } : {}), ...(d.categories.length ? { categories: d.categories } : {}), ...(d.skills.length ? { skills: d.skills } : {}), ...(d.positions ? { positions: d.positions } : {}),
          };
          const j = await api<{ id: string }>("/api/jobs", {
            body: byMilestone
              ? { ...base, asset: f.asset, budget: totalText, milestones: parts.map((p) => ({ description: p.description.trim(), amount: p.amount.trim() })) }
              : { ...base, asset: f.asset, budget: f.budget },
          });
          router.push(`/jobs/${j.id}`);
        } catch (x) { setErr((x as Error).message); setBusy(false); }
      }}>
        <div><label className="label" htmlFor="t">Title</label><input id="t" className="field" value={f.title} onChange={set("title")} minLength={4} maxLength={120} required /></div>
        <div><label className="label" htmlFor="r">Role</label><input id="r" className="field" value={f.role} onChange={set("role")} maxLength={60} placeholder="e.g. Illustrator, Rust developer" /></div>
        <div><label className="label" htmlFor="d">What needs doing</label><AutoGrowTextarea id="d" className="field min-h-32 py-2.5" value={f.description} onChange={set("description")} minLength={10} maxLength={5000} required /><p className="hint">Be specific about deliverables. The freelancer's proof is checked against this.</p></div>

        {config?.milestonesConfigured && (
          <fieldset>
            <legend className="label">How you pay</legend>
            <div role="radiogroup" className="grid gap-2 sm:grid-cols-2">
              {([["once", "All at once", "One payment, released when you approve the work."], ["milestones", "By milestone", "Split the job into parts and pay each part as it is done."]] as const).map(([value, name, note]) => (
                <label key={value} className={`cursor-pointer rounded-xl border px-3.5 py-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-cobalt ${mode === value ? "border-cobalt bg-cobalt-soft" : "border-line"}`}>
                  <input type="radio" name="mode" value={value} checked={mode === value} onChange={() => setMode(value)} className="sr-only" />
                  <span className="block font-semibold">{name}</span>
                  <span className="block text-sm text-slate">{note}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        <PositionsField value={details} onChange={setDetails} />

        {byMilestone ? (
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <p className="label mb-0">Milestones</p>
              <p className="flex items-center gap-2.5 text-sm font-semibold"><span aria-hidden>Paid in</span>{paidIn}</p>
            </div>
            <ol className="space-y-3">
              {parts.map((p, i) => (
                <li key={i} className="rounded-2xl border border-line bg-cloud/60 p-3.5">
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <p className="flex items-center gap-2 font-semibold"><span className="grid size-7 place-items-center rounded-full bg-ink text-sm text-white">{i + 1}</span> Milestone {i + 1}</p>
                    {parts.length > 2 && (
                      <button type="button" className="inline-flex min-h-9 items-center gap-1 rounded-full px-2.5 text-sm font-semibold text-slate hover:bg-white hover:text-ink" onClick={() => setParts(parts.filter((_, n) => n !== i))}>
                        <X size={15} aria-hidden /> Remove<span className="sr-only"> milestone {i + 1}</span>
                      </button>
                    )}
                  </div>
                  <div className="grid gap-2.5 sm:grid-cols-[1fr_11rem]">
                    <div className="min-w-0">
                      <label className="label" htmlFor={`m-what-${i}`}>What gets delivered</label>
                      <input id={`m-what-${i}`} className="field" placeholder="e.g. Final logo files" value={p.description} onChange={(e) => setPart(i, "description", e.target.value)} minLength={3} maxLength={200} required />
                    </div>
                    <div className="min-w-0">
                      <label className="label" htmlFor={`m-amt-${i}`}>Amount</label>
                      <div className="relative">
                        <input id={`m-amt-${i}`} className="field tabular" style={{ paddingRight: "4rem" }} inputMode="decimal" placeholder="0.00" value={p.amount} onChange={(e) => setPart(i, "amount", e.target.value.replace(/[^0-9.]/g, ""))} required />
                        <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-sm font-semibold text-slate">{f.asset}</span>
                      </div>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <button type="button" className="btn-outline" disabled={parts.length >= MAX_PARTS} onClick={() => setParts([...parts, { description: "", amount: "" }])}><Plus size={16} aria-hidden /> Add milestone</button>
              <p className="text-sm">Total <b className="tabular">{totalText} {f.asset}</b> <FiatValue asset={f.asset} amount={totalText} hideUsdForUsdc className="text-slate" /></p>
            </div>
            <p className="hint">You lock the total once. Each milestone is paid when you approve it. The money is held by a Trustless Work escrow contract on Stellar, not by Senda.</p>
          </div>
        ) : (
          <div><label className="label" htmlFor="b">Budget</label>
            {/* The amount and the currency it is paid in, side by side. */}
            <div className="flex flex-wrap items-center gap-2.5">
              <input id="b" className="field tabular min-w-0 flex-1 basis-28 sm:max-w-xs" inputMode="decimal" placeholder="0.00" value={f.budget} onChange={set("budget")} aria-describedby="b-in" required />
              {paidIn}
            </div>
            <span id="b-in" className="sr-only">Paid in {f.asset}</span>
            <FiatValue asset={f.asset} amount={f.budget} hideUsdForUsdc className="hint block" />
          </div>
        )}
        <div className="min-w-0"><label className="label" htmlFor="dl">Deadline</label><input id="dl" type="datetime-local" className="field" value={f.deadline} onChange={set("deadline")} required /><p className="hint">{byMilestone ? "The date the whole job should be finished by." : "If no proof arrives by the deadline, you can reclaim the escrow in full."}</p></div>
        <JobDetailsFields value={details} onChange={setDetails} />
        <ActionError error={err} onClose={() => setErr(null)} />
        <button className="btn-primary" disabled={busy || (byMilestone && total <= 0) || !!countProblem(details)}>{busy ? "Posting" : "Post job"}</button>
      </form>
    </div>
  );
}
