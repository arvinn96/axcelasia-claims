import { eq, sql } from "drizzle-orm";
import { Briefcase, Lock, Plus } from "lucide-react";
import { getDb } from "@/db";
import { clients, jobCodeMembers, jobCodes, streams } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { closeDate, jobPhase, PHASE_LABEL, type JobPhase } from "@/lib/jobcodes";
import { fmtDate } from "@/lib/dates";
import { rm } from "@/lib/money";
import { Badge, Card, CellText, EmptyState, FilterPills, LinkButton, PageHeader, Table, Td } from "@/components/ui";
import { Flash } from "../_components/Flash";
import { PHASE_COLOR } from "./_components/phase";

const FILTERS: Array<{ key: string; label: string }> = [
  { key: "", label: "All" },
  { key: "active", label: "Active" },
  { key: "buffer", label: "In buffer" },
  { key: "not_started", label: "Not started" },
  { key: "draft", label: "Draft" },
  { key: "closed", label: "Closed" },
];

export default async function JobCodesPage({ searchParams }: { searchParams: Promise<{ phase?: string; error?: string; ok?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = await getDb();
  const rows = await db
    .select({ job: jobCodes, clientName: clients.name })
    .from(jobCodes)
    .innerJoin(streams, eq(jobCodes.streamId, streams.id))
    .innerJoin(clients, eq(streams.clientId, clients.id))
    .orderBy(jobCodes.code);
  const counts = await db
    .select({ jobCodeId: jobCodeMembers.jobCodeId, n: sql<number>`count(*)::int` })
    .from(jobCodeMembers)
    .groupBy(jobCodeMembers.jobCodeId);
  const countMap = new Map(counts.map((c) => [c.jobCodeId, c.n]));
  const phaseOf = new Map(rows.map((r) => [r.job.id, jobPhase(r.job)]));
  const filtered = rows.filter((r) => !sp.phase || phaseOf.get(r.job.id) === sp.phase);
  const perPhase = (k: string) => (k ? rows.filter((r) => phaseOf.get(r.job.id) === k).length : rows.length);
  const pills = FILTERS.filter((f) => f.key === "" || f.key === sp.phase || f.key !== "not_started" || perPhase(f.key) > 0).map((f) => ({
    key: f.key,
    label: f.label,
    count: perPhase(f.key),
    href: f.key ? `/admin/job-codes?phase=${f.key}` : "/admin/job-codes",
  }));
  const newButton = <LinkButton href="/admin/job-codes/new" icon={Plus}>New job code</LinkButton>;

  return (
    <>
      <PageHeader title="Job codes" subtitle="Manage project teams and the job codes they claim against." actions={newButton} />
      <Flash error={sp.error} ok={sp.ok} />
      {rows.length === 0 ? (
        <EmptyState icon={Briefcase} title="No job codes yet" action={newButton}>
          Create a job code for a client and add the people who will work on it.
        </EmptyState>
      ) : (
        <Card flush title="All job codes" description="Phase follows the dates: claims are accepted while active and during the buffer after the end date." actions={<FilterPills items={pills} active={sp.phase ?? ""} />}>
          <Table
            head={["Job code", { label: "Close date", className: "hidden md:table-cell" }, "Phase", { label: "Engagement fee", align: "right" }, { label: "Team", align: "right", className: "hidden sm:table-cell" }, ""]}
            empty={
              <span>
                No job codes in this phase. <LinkButton href="/admin/job-codes" variant="ghost" size="sm">Show all</LinkButton>
              </span>
            }
          >
            {filtered.map(({ job, clientName }) => {
              const phase = phaseOf.get(job.id) as JobPhase;
              const n = countMap.get(job.id) ?? 0;
              return (
                <tr key={job.id} className="hover:bg-slate-50/60 [&>td]:align-middle">
                  <Td>
                    <CellText
                      href={`/admin/job-codes/${job.id}`}
                      primary={
                        <span className="inline-flex flex-wrap items-center gap-x-2">
                          <span className="num text-slate-500">{job.code}</span>
                          <span>{job.name}</span>
                          {job.confidential ? (
                            <span className="inline-flex items-center gap-1 text-xs font-normal text-violet-700">
                              <Lock className="h-3 w-3" aria-hidden="true" /> Confidential
                            </span>
                          ) : null}
                        </span>
                      }
                      secondary={clientName}
                    />
                  </Td>
                  <Td className="hidden whitespace-nowrap text-slate-600 md:table-cell">{fmtDate(closeDate(job))}</Td>
                  <Td>
                    <Badge color={PHASE_COLOR[phase]} dot>{PHASE_LABEL[phase]}</Badge>
                  </Td>
                  <Td num>{job.engagementFee == null ? <span className="text-slate-400">–</span> : rm(job.engagementFee)}</Td>
                  <Td num className="hidden text-slate-600 sm:table-cell">{n}</Td>
                  <Td className="w-px text-right">
                    <LinkButton href={`/admin/job-codes/${job.id}`} variant="secondary" size="sm">Open</LinkButton>
                  </Td>
                </tr>
              );
            })}
          </Table>
        </Card>
      )}
    </>
  );
}
