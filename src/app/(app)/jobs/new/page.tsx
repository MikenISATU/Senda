"use client";

import { ActionError } from "@/components/ui/Dialogs";
import { Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PageHeader } from "@/components/app/AppShell";
import { FiatValue } from "@/components/app/FiatValue";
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
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const setPart = (i: number, k: keyof Part, v: string) => setParts(parts.map((p, n) => (n === i ? { ...p, [k]: v } : p)));
  const byMilestone = mode === "milestones";
  const total = parts.reduce((n, p) => n + (Number(p.amount) > 0 ? Number(p.amount) : 0), 0);
  const totalText = String(Math.round(total * 1e7) / 1e7);

  return (
    <div className="mx-auto w-full max-w-[780px] px-4 md:px-6">
      <PageHeader flush title="Post a job" />
      <form className="sheet space-y-4 p-5" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr(null);
        try {
          const base = { title: f.title, description: f.description, role: f.role || undefined, deadline: new Date(f.deadline).toISOString() };
          const j = await api<{ id: string }>("/api/jobs", {
            body: byMilestone
              ? { ...base, asset: "USDC", budget: totalText, milestones: parts.map((p) => ({ description: p.description.trim(), amount: p.amount.trim() })) }
              : { ...base, asset: f.asset, budget: f.budget },
          });
          router.push(`/jobs/${j.id}`);
        } catch (x) { setErr((x as Error).message); setBusy(false); }
      }}>
        <div><label className="label" htmlFor="t">Title</label><input id="t" className="field" value={f.title} onChange={set("title")} minLength={4} maxLength={120} required /></div>
        <div><label className="label" htmlFor="r">Role</label><input id="r" className="field" value={f.role} onChange={set("role")} maxLength={60} placeholder="e.g. Illustrator, Rust developer" /></div>
        <div><label className="label" htmlFor="d">What needs doing</label><textarea id="d" className="field min-h-32 py-2.5" value={f.description} onChange={set("description")} minLength={10} maxLength={5000} required /><p className="hint">Be specific about deliverables. The freelancer's proof is checked against this.</p></div>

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

        {byMilestone ? (
          <div>
            <p className="label">Milestones</p>
            <ul className="space-y-2">
              {parts.map((p, i) => (
                <li key={i} className="grid grid-cols-[1fr_auto] items-center gap-2 sm:grid-cols-[1fr_8rem_auto]">
                  <input aria-label={`Milestone ${i + 1}: what gets delivered`} className="field col-span-2 sm:col-span-1" placeholder={`${i + 1}. What gets delivered`} value={p.description} onChange={(e) => setPart(i, "description", e.target.value)} minLength={3} maxLength={200} required />
                  <input aria-label={`Milestone ${i + 1}: amount in USDC`} className="field tabular" inputMode="decimal" placeholder="Amount in USDC" value={p.amount} onChange={(e) => setPart(i, "amount", e.target.value.replace(/[^0-9.]/g, ""))} required />
                  <button type="button" aria-label={`Remove milestone ${i + 1}`} className="tap grid size-10 place-items-center rounded-full text-slate hover:bg-cloud hover:text-ink disabled:opacity-30" disabled={parts.length <= 2} onClick={() => setParts(parts.filter((_, n) => n !== i))}><X size={18} aria-hidden /></button>
                </li>
              ))}
            </ul>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <button type="button" className="btn-outline" disabled={parts.length >= MAX_PARTS} onClick={() => setParts([...parts, { description: "", amount: "" }])}><Plus size={16} aria-hidden /> Add milestone</button>
              <p className="text-sm">Total <b className="tabular">{totalText} USDC</b> <FiatValue asset="USDC" amount={totalText} hideUsdForUsdc className="text-slate" /></p>
            </div>
            <p className="hint">Paid in USDC. The money is held by a Trustless Work escrow contract on Stellar, and each milestone is paid when you approve it.</p>
          </div>
        ) : (
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <div><label className="label" htmlFor="b">Budget</label><input id="b" className="field tabular" inputMode="decimal" value={f.budget} onChange={set("budget")} required /><FiatValue asset={f.asset} amount={f.budget} hideUsdForUsdc className="hint block" /></div>
            <div><label className="label" htmlFor="a">Asset</label><select id="a" className="field" value={f.asset} onChange={set("asset")}><option>USDC</option><option>XLM</option></select></div>
          </div>
        )}
        <div><label className="label" htmlFor="dl">Deadline</label><input id="dl" type="datetime-local" className="field" value={f.deadline} onChange={set("deadline")} required /><p className="hint">{byMilestone ? "The date the whole job should be finished by." : "If no proof arrives by the deadline, you can reclaim the escrow in full."}</p></div>
        <ActionError error={err} onClose={() => setErr(null)} />
        <button className="btn-primary" disabled={busy || (byMilestone && total <= 0)}>{busy ? "Posting" : "Post job"}</button>
      </form>
    </div>
  );
}
