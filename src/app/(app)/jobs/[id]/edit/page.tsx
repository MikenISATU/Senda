"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { PageHeader } from "@/components/app/AppShell";
import { FiatValue } from "@/components/app/FiatValue";
import { countProblem, type DetailsDraft, detailsFrom, draftFrom, EMPTY_DRAFT, JobDetailsFields, PositionsField } from "@/components/app/JobDetails";
import { AutoGrowTextarea } from "@/components/ui/AutoGrowTextarea";
import { Notice } from "@/components/ui/bits";
import { ActionError } from "@/components/ui/Dialogs";
import { PageSkeleton } from "@/components/ui/Loading";
import { useSession } from "@/lib/client/session";
import { detailsOf, editBlock } from "@/lib/job-details";

type Job = {
  id: string; title: string; description: string; role: string | null; budget: string; asset: string; status: string; client_id: string; escrow_provider?: "senda" | "trustless_work";
  level?: string | null; categories?: string[] | null; skills?: string[] | null; positions_unit?: string | null; positions_count?: number | null;
};

/** The client changes a job's title, role, description, budget and details while it is open for applications. */
export default function EditJob() {
  const { id } = useParams<{ id: string }>();
  const { api, profile } = useSession();
  const router = useRouter();
  const { data, error } = useSWR(`/api/jobs/${id}`, (u: string) => api<{ job: Job }>(u));
  const [f, setF] = useState<{ title: string; role: string; description: string; budget: string } | null>(null);
  const [details, setDetails] = useState<DetailsDraft>(EMPTY_DRAFT);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Fill the form once, from the job as it is now.
  useEffect(() => {
    if (!data || f) return;
    const j = data.job;
    setF({ title: j.title, role: j.role ?? "", description: j.description, budget: String(Number(j.budget)) });
    setDetails(draftFrom(detailsOf(j)));
  }, [data, f]);

  if (error) return <div className="p-6"><Notice tone="danger">{(error as Error).message}</Notice></div>;
  if (!data || !f) return <PageSkeleton label="Loading job" />;
  const job = data.job;
  const blocked = profile ? editBlock(job, profile.id) : null;
  const byMilestone = job.escrow_provider === "trustless_work";
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  return (
    <div className="mx-auto w-full max-w-[780px] px-4 md:px-6">
      <PageHeader flush title="Edit job" />
      {blocked ? (
        <div className="sheet space-y-3 p-5">
          <Notice tone="warn">{blocked}</Notice>
          <Link href={`/jobs/${id}`} className="btn-outline">Back to the job</Link>
        </div>
      ) : (
        <form className="sheet space-y-4 p-5" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setErr(null);
          try {
            const d = detailsFrom(details);
            await api(`/api/jobs/${id}`, {
              method: "PATCH",
              body: { title: f.title, role: f.role.trim() || null, description: f.description, ...(byMilestone ? {} : { budget: f.budget }), level: d.level, categories: d.categories, skills: d.skills, positions: d.positions },
            });
            router.push(`/jobs/${id}`);
          } catch (x) { setErr((x as Error).message); setBusy(false); }
        }}>
          <div><label className="label" htmlFor="t">Title</label><input id="t" className="field" value={f.title} onChange={set("title")} minLength={4} maxLength={120} required /></div>
          <div><label className="label" htmlFor="r">Role</label><input id="r" className="field" value={f.role} onChange={set("role")} maxLength={60} placeholder="e.g. Illustrator, Rust developer" /></div>
          <div><label className="label" htmlFor="d">What needs doing</label><AutoGrowTextarea id="d" className="field min-h-32 py-2.5" value={f.description} onChange={set("description")} minLength={10} maxLength={5000} required /></div>
          <PositionsField value={details} onChange={setDetails} />
          {byMilestone ? (
            <Notice tone="info">This job is paid by milestone. Its budget is the total of the milestones, so it is not changed here.</Notice>
          ) : (
            <div><label className="label" htmlFor="b">Budget</label>
              <div className="relative sm:max-w-xs">
                <input id="b" className="field tabular" style={{ paddingRight: "4rem" }} inputMode="decimal" placeholder="0.00" value={f.budget} onChange={(e) => setF({ ...f, budget: e.target.value.replace(/[^0-9.]/g, "") })} required />
                <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-sm font-semibold text-slate">{job.asset}</span>
              </div>
              <FiatValue asset={job.asset} amount={f.budget} hideUsdForUsdc className="hint block" />
            </div>
          )}
          <JobDetailsFields value={details} onChange={setDetails} />
          <p className="text-sm text-slate">To change the deadline, use Reschedule on the job page. People who already applied are told when the budget changes.</p>
          <ActionError error={err} onClose={() => setErr(null)} />
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary" disabled={busy || !!countProblem(details)}>{busy ? "Saving" : "Save changes"}</button>
            <Link href={`/jobs/${id}`} className="btn-ghost">Cancel</Link>
          </div>
        </form>
      )}
    </div>
  );
}
