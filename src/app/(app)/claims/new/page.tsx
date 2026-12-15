import { inArray } from "drizzle-orm";
import { Briefcase, HeartPulse } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/db";
import { clients, streams } from "@/db/schema";
import { canSeeJob, closeDate, jobPhase, myJobCodes } from "@/lib/jobcodes";
import { today } from "@/lib/dates";
import { Button, Card, Field, FilterPills, Input, LinkButton, Notice, PageHeader, Select } from "@/components/ui";
import { principalsFor } from "@/lib/claims/access";
import { createClaim } from "../actions";
import { CloseIn } from "../_components/List";

/** Up to this many open job codes are shown as cards; more fall back to a drop-down. */
const CARD_LIMIT = 8;

export default async function NewClaimPage({ searchParams }: { searchParams: Promise<{ error?: string; for?: string }> }) {
  const user = await requireUser();
  const db = await getDb();
  const sp = await searchParams;
  const principals = await principalsFor(db, user.id);
  const forId = Number(sp.for);
  const claimant = principals.find((p) => p.id === forId) ?? user;
  const jobs = (await myJobCodes(db, claimant.id))
    .filter((j) => ["active", "buffer"].includes(jobPhase(j)))
    .sort((a, b) => a.code.localeCompare(b.code));
  const t = today();

  // Client name for each job (code name instead when the job is confidential and the viewer may not see it).
  const streamRows = jobs.length ? await db.select().from(streams).where(inArray(streams.id, [...new Set(jobs.map((j) => j.streamId))])) : [];
  const clientRows = streamRows.length ? await db.select().from(clients).where(inArray(clients.id, [...new Set(streamRows.map((s) => s.clientId))])) : [];
  const clientOf = new Map<number, string>();
  for (const j of jobs) {
    const s = streamRows.find((x) => x.id === j.streamId);
    const c = s ? clientRows.find((x) => x.id === s.clientId) : undefined;
    clientOf.set(j.id, (await canSeeJob(db, user, j)) ? c?.name ?? "" : j.codeName ?? "Confidential");
  }
  const asCards = jobs.length > 0 && jobs.length < CARD_LIMIT;

  const kinds = [
    { v: "project", t: "Project expense", d: "Travel, meals, mileage and other costs for a job code.", icon: Briefcase, checked: true, id: "kind-project" },
    { v: "benefit", t: "Staff benefit", d: "Medical, phone and similar benefits, approved by your line manager.", icon: HeartPulse, checked: false, id: "kind-benefit" },
  ];

  return (
    <div className="max-w-3xl">
      <PageHeader title="New claim" subtitle="Choose what you are claiming for. You add the expenses on the next page." back={{ href: "/claims", label: "Back to my claims" }} />
      {sp.error ? <Notice tone="error">{sp.error}</Notice> : null}

      {principals.length ? (
        <div className="mb-5 flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium text-slate-700">Claim for</span>
          <FilterPills
            active={claimant.id === user.id ? "me" : String(claimant.id)}
            items={[{ key: "me", label: "Myself", href: "/claims/new" }, ...principals.map((p) => ({ key: String(p.id), label: p.name, href: `/claims/new?for=${p.id}` }))]}
          />
        </div>
      ) : null}

      <form action={createClaim} className="group/new">
        {claimant.id !== user.id ? <input type="hidden" name="onBehalfOf" value={claimant.id} /> : null}
        <Card
          title={claimant.id === user.id ? "Claim details" : `Claim details for ${claimant.name}`}
          footer={
            <>
              <Button type="submit">Create claim</Button>
              <LinkButton href="/claims" variant="secondary">Cancel</LinkButton>
            </>
          }
        >
          <div className="space-y-6">
            <fieldset className="min-w-0">
              <legend className="mb-2 text-sm font-medium text-slate-700">What are you claiming for?</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {kinds.map((o) => (
                  <label key={o.v} className="relative block cursor-pointer">
                    <input type="radio" id={o.id} name="kind" value={o.v} defaultChecked={o.checked} className="peer sr-only" />
                    <span className="flex h-full items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-slate-300 peer-checked:border-brand-600 peer-checked:bg-brand-50/60 peer-checked:ring-1 peer-checked:ring-brand-600 peer-focus-visible:ring-2 peer-focus-visible:ring-brand-500">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
                        <o.icon className="h-[18px] w-[18px]" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 pr-6">
                        <span className="block text-sm font-semibold text-slate-900">{o.t}</span>
                        <span className="mt-0.5 block text-sm text-slate-500">{o.d}</span>
                      </span>
                    </span>
                    <span aria-hidden="true" className="absolute right-3.5 top-3.5 h-4 w-4 rounded-full border border-slate-300 bg-white peer-checked:border-[5px] peer-checked:border-brand-600" />
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="group-has-[#kind-benefit:checked]/new:hidden">
              {jobs.length === 0 ? (
                <Notice tone="warn" title="You are not on any open job code" className="!mb-0">
                  Ask your engagement lead to add you to the job code, or choose Staff benefit above.
                </Notice>
              ) : asCards ? (
                <fieldset className="min-w-0">
                  <legend className="mb-2 text-sm font-medium text-slate-700">
                    Job code<span className="ml-0.5 text-red-600" aria-hidden="true">*</span>
                  </legend>
                  <div className="overflow-hidden rounded-xl border border-slate-200">
                    {jobs.map((j, i) => (
                      <label key={j.id} className={`relative block cursor-pointer ${i ? "border-t border-slate-200" : ""}`}>
                        <input type="radio" name="jobCodeId" value={j.id} defaultChecked={jobs.length === 1} className="peer sr-only" />
                        <span className="flex items-start gap-3 px-4 py-3 transition hover:bg-slate-50 peer-checked:bg-brand-50/70 peer-focus-visible:ring-2 peer-focus-visible:ring-inset peer-focus-visible:ring-brand-500">
                          <span aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 rounded-full border border-slate-300 bg-white" />
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                              <span className="text-sm font-semibold text-slate-900">{j.code}</span>
                              <CloseIn close={closeDate(j)} today={t} />
                            </span>
                            <span className="mt-0.5 block truncate text-sm text-slate-600">
                              {j.name}
                              {clientOf.get(j.id) ? <span className="text-slate-400"> · {clientOf.get(j.id)}</span> : null}
                            </span>
                          </span>
                        </span>
                        {/* the checked dot, drawn over the empty circle */}
                        <span aria-hidden="true" className="pointer-events-none absolute left-4 top-3.5 hidden h-4 w-4 rounded-full border-[5px] border-brand-600 bg-white peer-checked:block" />
                      </label>
                    ))}
                  </div>
                  <p className="mt-1.5 text-xs text-slate-500">Job codes that are open, or have ended but still accept claims.</p>
                </fieldset>
              ) : (
                <Field label="Job code" required hint="Job codes that are open, or have ended but still accept claims.">
                  <Select name="jobCodeId" defaultValue="">
                    <option value="">Choose…</option>
                    {jobs.map((j) => (
                      <option key={j.id} value={j.id}>{j.code} · {j.name}{clientOf.get(j.id) ? ` · ${clientOf.get(j.id)}` : ""}</option>
                    ))}
                  </Select>
                </Field>
              )}
            </div>

            <Field label="Title" hint="Optional. Helps you and your approver recognise the claim.">
              <Input name="title" placeholder="e.g. ABC fieldwork, week of 30 Nov" maxLength={200} />
            </Field>
          </div>
        </Card>
      </form>
    </div>
  );
}
