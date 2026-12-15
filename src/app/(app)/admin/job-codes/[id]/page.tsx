import { parseId } from "@/lib/finance/common";
import { notFound } from "next/navigation";
import { and, desc, eq, or } from "drizzle-orm";
import { Lock, MapPin, Pencil, Ruler, Trash2, UserMinus, Users } from "lucide-react";
import { getDb } from "@/db";
import { auditLog, clientSites, clients, jobCodeMembers, jobCodes, streams, users } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { closeDate, jobPhase, PHASE_LABEL } from "@/lib/jobcodes";
import { fmtDate } from "@/lib/dates";
import { num } from "@/lib/money";
import { getSetting } from "@/lib/settings";
import { getIntegration } from "@/lib/integrations";
import { ROLE_LABEL } from "@/lib/admin/common";
import { Badge, Button, ButtonRow, Card, EmptyState, Field, Input, LinkButton, Notice, PageHeader, Select, Table, Tabs, Td } from "@/components/ui";
import { WorkingButton } from "@/components/WorkingButton";
import { IconConfirmButton } from "../../_components/IconConfirmButton";
import { PersonCell } from "../../_components/Avatar";
import { SmallSelect } from "../../_components/Compact";
import { Flash } from "../../_components/Flash";
import { ConfirmButton } from "../../_components/ConfirmButton";
import { JobCodeForm } from "../_components/JobCodeForm";
import { PHASE_COLOR } from "../_components/phase";
import { addMember, changeMemberRole, confirmSite, deleteDraftJob, deleteSite, measureSite, removeMember, saveSite } from "../actions";

const ROLE_COLOR = { lead: "purple", approver: "blue", member: "gray" } as const;
const ROLE_ORDER = { lead: 0, approver: 1, member: 2 } as const;

export default async function JobCodePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; ok?: string; tab?: string; edit?: string }>;
}) {
  await requireAdmin();
  const { id: rawId } = await params;
  const sp = await searchParams;
  const id = parseId(rawId) ?? 0;
  if (!(id > 0)) notFound();
  const db = await getDb();
  const [job] = await db.select().from(jobCodes).where(eq(jobCodes.id, id));
  if (!job) notFound();
  const tab = sp.tab === "team" || sp.tab === "sites" ? sp.tab : "details";
  const [where] = await db
    .select({ clientId: clients.id, clientName: clients.name })
    .from(streams)
    .innerJoin(clients, eq(streams.clientId, clients.id))
    .where(eq(streams.id, job.streamId));
  const members = (
    await db
      .select({ m: jobCodeMembers, name: users.name, title: users.title })
      .from(jobCodeMembers)
      .innerJoin(users, eq(jobCodeMembers.userId, users.id))
      .where(eq(jobCodeMembers.jobCodeId, id))
      .orderBy(users.name)
  ).sort((a, b) => ROLE_ORDER[a.m.role] - ROLE_ORDER[b.m.role]);
  const sites = await db.select().from(clientSites).where(eq(clientSites.jobCodeId, id)).orderBy(clientSites.id);
  const phase = jobPhase(job);
  const base = `/admin/job-codes/${id}`;

  return (
    <>
      <PageHeader
        back={{ href: "/admin/job-codes", label: "Back to job codes" }}
        title={job.name}
        meta={
          <>
            <span className="num font-medium text-slate-700">{job.code}</span>
            <span className="text-slate-300">·</span>
            <span>{where?.clientName}</span>
            <Badge color={PHASE_COLOR[phase]} dot>{PHASE_LABEL[phase]}</Badge>
            <span className="text-slate-500">
              {fmtDate(job.startDate)} – {fmtDate(job.endDate)} · closes {fmtDate(closeDate(job))}
            </span>
            {job.confidential ? (
              <Badge color="purple">
                <Lock className="h-3 w-3" aria-hidden="true" /> Confidential{job.codeName ? `: ${job.codeName}` : ""}
              </Badge>
            ) : null}
          </>
        }
      />
      <Tabs
        active={tab}
        items={[
          { key: "details", label: "Details", href: base },
          { key: "team", label: "Team", href: `${base}?tab=team`, count: members.length },
          { key: "sites", label: "Client sites", href: `${base}?tab=sites`, count: sites.length },
        ]}
      />
      <Flash error={sp.error} ok={sp.ok} />

      {tab === "details" ? <DetailsTab job={job} clientId={where?.clientId} /> : null}
      {tab === "details" && job.status === "draft" && !job.activatedOnce ? (
        <Card title="Delete draft" description="Deleting the draft removes its team and client sites and releases the job code.">
          <form action={deleteDraftJob}>
            <input type="hidden" name="jobCodeId" value={job.id} />
            <ConfirmButton variant="danger-outline" message={`Delete ${job.code} and release this job code?`}>Delete draft</ConfirmButton>
          </form>
        </Card>
      ) : null}
      {tab === "team" ? <TeamTab jobId={id} jobCode={job.code} members={members} /> : null}
      {tab === "sites" ? <SitesTab jobId={id} sites={sites} editId={parseId(sp.edit ?? "") ?? 0} /> : null}
    </>
  );
}

async function DetailsTab({ job, clientId }: { job: typeof jobCodes.$inferSelect; clientId?: number }) {
  const db = await getDb();
  const [options, defaultBuffer, defaultPercent] = await Promise.all([
    db.select({ id: clients.id, name: clients.name, code: clients.code }).from(clients)
      .where(clientId ? or(eq(clients.active, true), eq(clients.id, clientId)) : eq(clients.active, true))
      .orderBy(clients.name),
    getSetting(db, "default_buffer_days"),
    getSetting(db, "disbursement_percent", { jobCodeId: job.id }),
  ]);
  return <JobCodeForm job={job} clients={options} clientId={clientId} defaultBuffer={defaultBuffer} defaultPercent={defaultPercent} />;
}

async function TeamTab({
  jobId,
  jobCode,
  members,
}: {
  jobId: number;
  jobCode: string;
  members: Array<{ m: typeof jobCodeMembers.$inferSelect; name: string; title: string | null }>;
}) {
  const db = await getDb();
  const memberIds = new Set(members.map((m) => m.m.userId));
  const others = (await db.select().from(users).where(eq(users.active, true)).orderBy(users.name)).filter((u) => !memberIds.has(u.id));
  const hasLead = members.some((m) => m.m.role === "lead");
  return (
    <>
      {!hasLead && members.length ? (
        <Notice tone="warn" title="No engagement lead">Claims above the second sign-off threshold need the engagement lead. Give one person the role Engagement lead.</Notice>
      ) : null}
      <Card
        flush
        title="Team"
        description="People who can claim against this job code. The engagement lead and approvers sign off claims."
        footer={
          <form action={addMember} className="flex w-full flex-wrap items-end gap-3">
            <input type="hidden" name="jobCodeId" value={jobId} />
            <Field label="Add a person" className="w-full sm:w-64">
              <Select name="userId" required defaultValue="">
                <option value="" disabled>{others.length ? "Choose a person" : "Everyone is on the team"}</option>
                {others.map((u) => <option key={u.id} value={u.id}>{u.name}{u.title ? `, ${u.title}` : ""}</option>)}
              </Select>
            </Field>
            <Field label="Role" className="w-full sm:w-48">
              <Select name="role" defaultValue="member">
                {Object.entries(ROLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Select>
            </Field>
            <Button type="submit" variant="secondary" disabled={!others.length}>Add to team</Button>
          </form>
        }
      >
        {members.length === 0 ? (
          <div className="p-5">
            <EmptyState icon={Users} title="Nobody on this team yet">Add the engagement lead first, then approvers and members, using the form below.</EmptyState>
          </div>
        ) : (
          <Table head={["Person", { label: "Role", className: "hidden sm:table-cell" }, "Change role", { label: "", className: "w-px" }]}>
            {members.map(({ m, name, title }) => (
              <tr key={m.id} className="[&>td]:align-middle">
                <Td>
                  <PersonCell name={name} secondary={title ?? undefined} />
                </Td>
                <Td className="hidden sm:table-cell">
                  <Badge color={ROLE_COLOR[m.role]} dot>{ROLE_LABEL[m.role]}</Badge>
                </Td>
                <Td>
                  <form action={changeMemberRole} className="flex items-center gap-2">
                    <input type="hidden" name="jobCodeId" value={jobId} />
                    <input type="hidden" name="memberId" value={m.id} />
                    <SmallSelect name="role" defaultValue={m.role} aria-label={`Role for ${name}`} className="w-44">
                      {Object.entries(ROLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </SmallSelect>
                    <Button type="submit" variant="secondary" size="sm">Save</Button>
                  </form>
                </Td>
                <Td className="text-right">
                  <form action={removeMember}>
                    <input type="hidden" name="jobCodeId" value={jobId} />
                    <input type="hidden" name="memberId" value={m.id} />
                    <IconConfirmButton label={`Remove ${name} from the team`} message={`Remove ${name} from this team? They will no longer be able to claim against ${jobCode}.`}><UserMinus aria-hidden="true" /></IconConfirmButton>
                  </form>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

async function SitesTab({ jobId, sites, editId }: { jobId: number; sites: Array<typeof clientSites.$inferSelect>; editId: number }) {
  const db = await getDb();
  const mapsOn = !!(await getIntegration(db, "GOOGLE_MAPS_API_KEY"));
  // The date a distance was last measured by Google Maps comes from the audit log.
  const measuredOn = new Map<number, Date>();
  for (const a of await db.select().from(auditLog).where(and(eq(auditLog.entity, "client_site"), eq(auditLog.action, "measure_distance"))).orderBy(desc(auditLog.id))) {
    if (a.entityId != null && !measuredOn.has(a.entityId)) measuredOn.set(a.entityId, a.createdAt);
  }
  const base = `/admin/job-codes/${jobId}?tab=sites`;

  return (
    <Card
      flush
      title="Client sites"
      description="Places staff travel to for this project. The return distance from the default office is used for mileage claims."
      actions={mapsOn ? <Badge color="green" dot>Google Maps on</Badge> : null}
      footer={
        <form action={saveSite} className="grid w-full gap-3 sm:grid-cols-[12rem_minmax(0,1fr)_10rem_auto] sm:items-end">
          <input type="hidden" name="jobCodeId" value={jobId} />
          <Field label="New site">
            <Input name="label" required placeholder="e.g. Client HQ" />
          </Field>
          <Field label="Address">
            <Input name="address" required placeholder="Street, city" />
          </Field>
          <Field label="Return km">
            <Input name="returnKm" type="number" step="0.1" min={0} required={!mapsOn} placeholder={mapsOn ? "Measure for me" : "e.g. 42.0"} />
          </Field>
          {mapsOn ? <WorkingButton working="Adding the site" detail="Google Maps is measuring the distance. This takes a few seconds." variant="secondary">Add site</WorkingButton> : <Button type="submit" variant="secondary">Add site</Button>}
        </form>
      }
    >
      {!mapsOn ? (
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 bg-slate-50/70 px-5 py-3 text-sm text-slate-600">
          <Ruler className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          <span className="min-w-0 flex-1">Google Maps is not set up, so distances are typed in by hand.</span>
          <LinkButton href="/admin/integrations" variant="ghost" size="sm">Set up Google Maps</LinkButton>
        </div>
      ) : (
        <div className="border-b border-slate-100 bg-slate-50/70 px-5 py-3 text-sm text-slate-600">
          Leave the distance blank when adding a site and Google Maps measures it from the default office and back.
        </div>
      )}
      {sites.length === 0 ? (
        <div className="p-5">
          <EmptyState icon={MapPin} title="No client sites yet">Add the first site below so staff can claim mileage to it.</EmptyState>
        </div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {sites.map((s) =>
            s.id === editId ? (
              <li key={s.id} className="bg-brand-50/30 px-5 py-4">
                <form action={saveSite} className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)_10rem] sm:items-end">
                  <input type="hidden" name="jobCodeId" value={jobId} />
                  <input type="hidden" name="siteId" value={s.id} />
                  <Field label="Label"><Input name="label" required defaultValue={s.label} /></Field>
                  <Field label="Address"><Input name="address" required defaultValue={s.address} /></Field>
                  <Field label="Return km"><Input name="returnKm" type="number" step="0.1" min={0} required={!mapsOn} defaultValue={s.returnKmFromOffice ?? ""} /></Field>
                  <ButtonRow className="sm:col-span-3">
                    <Button type="submit" size="sm">Save site</Button>
                    <LinkButton href={base} variant="ghost" size="sm">Cancel</LinkButton>
                  </ButtonRow>
                </form>
              </li>
            ) : (
              <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                  <MapPin className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1 basis-56">
                  <div className="text-sm font-medium text-slate-900">{s.label}</div>
                  <div className="truncate text-xs text-slate-500">{s.address}</div>
                </div>
                <div className="w-28 text-right">
                  <div className="num text-sm font-semibold text-slate-900">{s.returnKmFromOffice == null ? "–" : `${num(s.returnKmFromOffice, 1)} km`}</div>
                  <div className="text-xs text-slate-500">return</div>
                </div>
                <div className="w-52">
                  {s.measuredBy === "google" ? (
                    <Badge color="green" dot>Google Maps{measuredOn.get(s.id) ? `, ${fmtDate(measuredOn.get(s.id)!)}` : ""}</Badge>
                  ) : s.measuredBy === "staff" ? (
                    <Badge color="amber" dot>Entered by staff</Badge>
                  ) : (
                    <Badge color="gray" dot>Typed in</Badge>
                  )}
                </div>
                <div className="ml-auto flex items-center gap-1.5">
                  {s.measuredBy === "staff" ? (
                    <form action={confirmSite}>
                      <input type="hidden" name="jobCodeId" value={jobId} />
                      <input type="hidden" name="siteId" value={s.id} />
                      <Button type="submit" variant="secondary" size="sm">Confirm distance</Button>
                    </form>
                  ) : null}
                  {mapsOn ? (
                    <form action={measureSite}>
                      <input type="hidden" name="jobCodeId" value={jobId} />
                      <input type="hidden" name="siteId" value={s.id} />
                      <WorkingButton working="Measuring with Google Maps" variant="ghost" size="sm">Measure</WorkingButton>
                    </form>
                  ) : null}
                  <LinkButton href={`${base}&edit=${s.id}`} variant="ghost" size="sm" icon={Pencil}>Edit</LinkButton>
                  <form action={deleteSite}>
                    <input type="hidden" name="jobCodeId" value={jobId} />
                    <input type="hidden" name="siteId" value={s.id} />
                    <IconConfirmButton label={`Delete the site ${s.label}`} message={`Delete the site "${s.label}"? Existing claims keep their saved distance.`}><Trash2 aria-hidden="true" /></IconConfirmButton>
                  </form>
                </div>
              </li>
            ),
          )}
        </ul>
      )}
    </Card>
  );
}
