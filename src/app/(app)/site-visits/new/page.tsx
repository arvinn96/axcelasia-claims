import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { clientSites, expenseCategories, jobCodes, offices, users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { canSeeJob, jobPhase, membershipRole, myJobCodes } from "@/lib/jobcodes";
import { today } from "@/lib/dates";
import { editableVisitClaim } from "@/lib/claims/sitevisits";
import { parseId } from "@/lib/claims/validate";
import { CalendarCheck, MapPin, Plus } from "lucide-react";
import { Button, Card, Disclosure, EmptyState, Field, Input, LinkButton, Notice, PageHeader, SectionTitle, Select } from "@/components/ui";
import { PlanSteps } from "../_components/Steps";
import { DayPicker } from "../_components/DayPicker";
import { createPlan } from "../actions";

function TollField({ name }: { name: string }) {
  return (
    <Field label="Usual return toll, RM" hint="Optional. Adds a toll line for each ticked day; it needs your statement or receipt.">
      <Input type="number" step="0.01" min="0" max="10000" name={name} placeholder="0.00" className="num" />
    </Field>
  );
}

export default async function NewSiteVisitPage({ searchParams }: { searchParams: Promise<{ claim?: string; job?: string; vehicle?: string; office?: string; error?: string; step?: string }> }) {
  const user = await requireUser();
  const db = await getDb();
  const sp = await searchParams;
  const claimId = parseId(sp.claim);
  const target = claimId ? await editableVisitClaim(db, user, claimId) : null;
  const [targetJob] = target?.jobCodeId ? await db.select().from(jobCodes).where(eq(jobCodes.id, target.jobCodeId)) : [];
  if (sp.claim !== undefined && (!target || !targetJob || !(await membershipRole(db, target.claimantId, targetJob.id)))) {
    return (
      <>
        <PageHeader title="Plan site visits" back={{ href: "/claims", label: "Back to my claims" }} />
        <Notice tone="error">This claim is no longer available for site visits.</Notice>
      </>
    );
  }
  const jobs = targetJob ? [targetJob] : (await myJobCodes(db, user.id)).filter((j) => ["active", "buffer"].includes(jobPhase(j)));
  const vehicles = await db.select().from(expenseCategories).where(eq(expenseCategories.isMileage, true)).orderBy(asc(expenseCategories.sortOrder));
  const offs = await db.select().from(offices).orderBy(asc(offices.id));
  const defOffice = offs.find((o) => o.isDefault) ?? offs[0];

  const job = targetJob ?? jobs.find((j) => j.id === Number(sp.job));
  const jobName = job ? (await canSeeJob(db, user, job)) ? job.name : job.codeName ?? "Confidential project" : null;
  const vehicleId = Number(sp.vehicle) || vehicles.find((v) => v.active)?.id;
  const [claimant] = target && target.claimantId !== user.id ? await db.select({ baseOfficeId: users.baseOfficeId }).from(users).where(eq(users.id, target.claimantId)) : [user];
  const officeId = Number(sp.office) || claimant?.baseOfficeId || defOffice?.id;
  const sites = job ? await db.select().from(clientSites).where(eq(clientSites.jobCodeId, job.id)).orderBy(asc(clientSites.id)) : [];
  const ready = !!(job && vehicleId && officeId) && sp.step !== "1" && (!target || !!sp.job);
  const vehicleName = vehicles.find((v) => v.id === vehicleId)?.name;
  const officeName = offs.find((o) => o.id === officeId)?.name;
  const to = job ? (job.endDate < today() ? job.endDate : today()) : today();

  const changeHref = job ? `/site-visits/new?job=${job.id}&vehicle=${vehicleId}&office=${officeId}&step=1${target ? `&claim=${target.id}` : ""}` : "/site-visits/new";
  const back = target ? { href: `/claims/${target.id}`, label: "Back to claim" } : { href: "/site-visits", label: "Back to site visits" };

  return (
    <div className="max-w-4xl">
      <PageHeader
        title="Plan site visits"
        subtitle={target ? `Mileage will be added to ${target.claimNo}${target.title ? ` · ${target.title}` : ""}.` : "Choose the job code, then tick the days you went to each client site."}
        back={back}
      />
      <PlanSteps current={ready ? 2 : 1} />
      {sp.error ? <Notice tone="error">{sp.error}</Notice> : null}

      {ready ? (
        <section className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3.5 shadow-card">
          <div className="min-w-0 text-sm">
            <div className="font-semibold text-slate-900">{job!.code} · {jobName}</div>
            <div className="mt-0.5 text-slate-500">{vehicleName} · starting from {officeName}</div>
          </div>
          <LinkButton href={changeHref} size="sm" variant="secondary">Change</LinkButton>
        </section>
      ) : jobs.length === 0 ? (
        <EmptyState icon={MapPin} title="You are not on any open job code" action={<LinkButton href="/claims" variant="secondary">Back to my claims</LinkButton>}>
          Site visits are claimed against a job code. Ask your engagement lead to add you to the job.
        </EmptyState>
      ) : (
        <form method="get">
          {target ? <input type="hidden" name="claim" value={target.id} /> : null}
          <Card
            title="Job code, vehicle and starting office"
            footer={
              <>
                <Button type="submit">Next: locations and days</Button>
                <LinkButton href={back.href} variant="secondary">Cancel</LinkButton>
              </>
            }
          >
            <div className="grid gap-4 sm:grid-cols-2">
              {targetJob ? (
                <div className="sm:col-span-2">
                  <div className="text-sm font-medium text-slate-700">Job code</div>
                  <div className="mt-1 text-sm text-slate-900">{targetJob.code} · {jobName}</div>
                  <input type="hidden" name="job" value={targetJob.id} />
                </div>
              ) : (
                <Field label="Job code" required className="sm:col-span-2">
                  <Select name="job" defaultValue={job?.id ?? ""} required>
                    <option value="">Choose…</option>
                    {jobs.map((j) => (<option key={j.id} value={j.id}>{j.code} · {j.name}</option>))}
                  </Select>
                </Field>
              )}
              <Field label="Vehicle">
                <Select name="vehicle" defaultValue={vehicleId}>
                  {vehicles.filter((v) => v.active).map((v) => (<option key={v.id} value={v.id}>{v.name}</option>))}
                </Select>
              </Field>
              <Field label="Start office" hint="Distances are measured from this office and back.">
                <Select name="office" defaultValue={officeId}>
                  {offs.map((o) => (<option key={o.id} value={o.id}>{o.name}</option>))}
                </Select>
              </Field>
            </div>
          </Card>
        </form>
      )}

      {ready ? (
        <form action={createPlan}>
          {target ? <input type="hidden" name="claimId" value={target.id} /> : null}
          <input type="hidden" name="jobCodeId" value={job!.id} />
          <input type="hidden" name="categoryId" value={vehicleId!} />
          <input type="hidden" name="startOfficeId" value={officeId!} />
          <SectionTitle title="Locations and days" description="Tick each day you went to a site. Weekends, public holidays and leave days are allowed; nothing is skipped for you. Leave a location empty if you did not go there." />
          {sites.length === 0 ? (
            <Notice tone="info">No client sites are set up for this job code yet. Add the place you visited as a new location below.</Notice>
          ) : null}
          {sites.map((s) => (
            <Card
              key={s.id}
              title={<span className="inline-flex items-center gap-2"><MapPin className="h-4 w-4 text-slate-400" aria-hidden="true" />{s.label}</span>}
              description={`${s.address} · ${s.returnKmFromOffice ?? "?"} km return from the office`}
            >
              <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_14rem]">
                <DayPicker name={`days_site_${s.id}`} from={job!.startDate} to={to} />
                <div className="md:border-l md:border-slate-100 md:pl-6">
                  <TollField name={`toll_site_${s.id}`} />
                </div>
              </div>
            </Card>
          ))}
          <div className="mb-6 space-y-3">
            {[0, 1].map((i) => (
              <Disclosure key={i} defaultOpen={sites.length === 0 && i === 0} summary={<span className="inline-flex items-center gap-2"><Plus className="h-4 w-4 text-slate-400" aria-hidden="true" />{i === 0 ? "Add a location that is not listed" : "Add another new location"}</span>}>
                <div className="grid gap-4 py-1 sm:grid-cols-2">
                  <Field label="Name of the place"><Input name={`newLabel_${i}`} placeholder="e.g. ABC branch, Penang" maxLength={200} /></Field>
                  <Field label="Address"><Input name={`newAddress_${i}`} maxLength={500} /></Field>
                  <Field label="Return distance (km)" hint="Office to site and back. An administrator confirms it later."><Input type="number" step="0.1" min="0.1" max="1000" name={`newKm_${i}`} className="num" /></Field>
                  <TollField name={`newToll_${i}`} />
                </div>
                <div className="mt-4 border-t border-slate-100 pt-4">
                  <DayPicker name={`days_new_${i}`} from={job!.startDate} to={to} />
                </div>
              </Disclosure>
            ))}
          </div>
          <Card
            title="Create the lines"
            footer={
              <>
                <Button type="submit" icon={CalendarCheck}>Create mileage lines</Button>
                <LinkButton href={changeHref} variant="secondary">Back</LinkButton>
              </>
            }
          >
            <p className="text-sm text-slate-600">One mileage line (and a toll line, where you entered a toll) is created for each day you ticked and added to {target ? target.claimNo : `a claim for ${job!.code}`}.</p>
          </Card>
        </form>
      ) : null}
    </div>
  );
}
