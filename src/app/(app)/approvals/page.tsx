import { eq } from "drizzle-orm";
import { ChevronRight, Inbox, Users, Wallet } from "lucide-react";
import Link from "next/link";
import { getDb } from "@/db";
import { advances, checks, claims, jobCodes, users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { canApprove, canGiveFinalApproval, needsLeadSignoff } from "@/lib/approvers";
import { fmtDate, today } from "@/lib/dates";
import { rm, sum } from "@/lib/money";
import { jobDisplay } from "@/lib/finance/common";
import { daysLabel, daysSince } from "@/lib/finance/display";
import { Badge, Card, CellText, EmptyState, LinkButton, Notice, PageHeader, Stat, Table, Td } from "@/components/ui";

function Flags({ red, amber }: { red: number; amber: number }) {
  if (!red && !amber) return <Badge color="green" dot>No problems</Badge>;
  return (
    <span className="inline-flex flex-wrap gap-1.5">
      {red ? <Badge color="red" dot>{red} problem{red > 1 ? "s" : ""}</Badge> : null}
      {amber ? <Badge color="amber" dot>{amber} to check</Badge> : null}
    </span>
  );
}

function Waiting({ days }: { days: number }) {
  return <span className={days > 5 ? "font-medium text-amber-700" : "text-slate-700"}>{daysLabel(days)}</span>;
}

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const db = await getDb();
  const t = today();
  const waiting = await db.select().from(claims).where(eq(claims.status, "with_approver")).orderBy(claims.submittedAt);
  const names = new Map((await db.select().from(users)).map((u) => [u.id, u]));
  const allChecks = await db.select().from(checks);
  const rows = [];
  for (const c of waiting) {
    if (!(await canApprove(db, user, c))) continue;
    const cc = allChecks.filter((k) => k.claimId === c.id);
    rows.push({
      c,
      job: await jobDisplay(db, user, c.jobCodeId),
      red: cc.filter((k) => k.result === "red").length,
      amber: cc.filter((k) => k.result === "amber").length,
      lead: await needsLeadSignoff(db, c),
      final: await canGiveFinalApproval(db, user, c),
      days: daysSince(c.submittedAt, t),
    });
  }
  const pendingAdv = (await db.select().from(advances).where(eq(advances.status, "pending")).orderBy(advances.createdAt)).filter((a) => names.get(a.claimantId)?.reportsToId === user.id);
  const jobs = new Map((await db.select().from(jobCodes)).map((j) => [j.id, j]));
  const hasTeam = [...names.values()].some((u) => u.reportsToId === user.id);
  const oldest = rows.length ? Math.max(...rows.map((r) => r.days)) : 0;
  const withProblems = rows.filter((r) => r.red).length;

  return (
    <div>
      <PageHeader
        title="Waiting for me"
        subtitle="Claims and advances that need your decision, oldest first."
        actions={hasTeam ? <LinkButton variant="secondary" icon={Users} href="/approvals/team">My team</LinkButton> : undefined}
      />
      {sp.done ? <Notice tone="success">{sp.done}</Notice> : null}
      {sp.error ? <Notice tone="error">{sp.error}</Notice> : null}

      {!rows.length && !pendingAdv.length ? (
        <EmptyState
          icon={Inbox}
          title="You are all caught up"
          action={hasTeam ? <LinkButton variant="secondary" icon={Users} href="/approvals/team">View my team</LinkButton> : <LinkButton variant="secondary" href="/">Go to home</LinkButton>}
        >
          Nothing needs your decision right now. When someone submits a claim or asks for an advance that you approve, it appears here and you get a notification.
        </EmptyState>
      ) : (
        <>
          <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <Stat label="Claims waiting" value={rows.length} hint={rows.length ? `${rm(sum(rows.map((r) => r.c.totalClaimable)))} claimable` : "None"} />
            <Stat label="Longest wait" value={rows.length ? daysLabel(oldest) : "–"} tone={oldest > 5 ? "attention" : "default"} hint={oldest > 5 ? "Please decide soon" : "Since submission"} />
            <Stat label="With a problem flag" value={withProblems} tone={withProblems ? "attention" : "default"} hint={withProblems ? "Check these carefully" : "No red flags"} />
            <Stat label="Advances waiting" value={pendingAdv.length} hint={pendingAdv.length ? rm(sum(pendingAdv.map((a) => a.amount))) : "None"} />
          </div>

          <Card flush title="Claims" description={rows.length ? "Open a claim to check each line, then approve, return or reject it." : undefined}>
            {!rows.length ? (
              <div className="p-5">
                <EmptyState icon={Inbox} title="No claims waiting">Claims that need your decision will appear here.</EmptyState>
              </div>
            ) : (
              <>
                {/* Phone: one tappable card per claim */}
                <ul className="divide-y divide-slate-100 sm:hidden">
                  {rows.map(({ c, job, red, amber, lead, final, days }) => (
                    <li key={c.id}>
                      <Link href={`/approvals/${c.id}`} className="flex items-start gap-3 px-4 py-3.5 active:bg-slate-50">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="truncate font-medium text-slate-900">{names.get(c.claimantId)?.name}</div>
                              <div className="truncate text-xs text-slate-500">
                                {c.claimNo} · {job ? job.code : "Staff benefit"}
                              </div>
                            </div>
                            <div className="num shrink-0 font-semibold text-slate-900">{rm(c.totalClaimable)}</div>
                          </div>
                          {c.title ? <div className="mt-1 truncate text-sm text-slate-600">{c.title}</div> : null}
                          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
                            <Flags red={red} amber={amber} />
                            <span className="text-slate-500">
                              Waiting <Waiting days={days} />
                            </span>
                            {lead ? <Badge color="purple">{final ? "Final approval" : "Recommend only"}</Badge> : null}
                          </div>
                        </div>
                        <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                      </Link>
                    </li>
                  ))}
                </ul>
                <Table className="hidden sm:block" head={["Claim", "Claimant", { label: "Job code", className: "hidden md:table-cell" }, "Waiting", "Flags", { label: "Claimable", align: "right" }, ""]}>
                  {rows.map(({ c, job, red, amber, lead, final, days }) => (
                    <tr key={c.id} className="hover:bg-slate-50/60">
                      <Td>
                        <CellText href={`/approvals/${c.id}`} primary={c.claimNo} secondary={c.title ?? undefined} />
                        {lead ? (
                          <div className="mt-1.5">
                            <Badge color="purple">{final ? "Needs your final approval" : "You recommend; the lead gives final approval"}</Badge>
                          </div>
                        ) : null}
                      </Td>
                      <Td className="whitespace-nowrap">
                        <CellText primary={names.get(c.claimantId)?.name ?? "Unknown"} secondary={names.get(c.claimantId)?.title ?? undefined} />
                      </Td>
                      <Td className="hidden whitespace-nowrap md:table-cell">
                        {job ? <CellText primary={job.code} secondary={job.confidentialHidden ? job.name : job.client} /> : <span className="text-slate-500">Staff benefit</span>}
                      </Td>
                      <Td className="whitespace-nowrap">
                        <Waiting days={days} />
                        <div className="mt-0.5 text-xs text-slate-500">Since {fmtDate(c.submittedAt)}</div>
                      </Td>
                      <Td className="whitespace-nowrap">
                        <Flags red={red} amber={amber} />
                      </Td>
                      <Td num className="font-medium text-slate-900">
                        {rm(c.totalClaimable)}
                      </Td>
                      <Td className="w-px text-right">
                        <LinkButton size="sm" variant="secondary" href={`/approvals/${c.id}`}>
                          Review
                        </LinkButton>
                      </Td>
                    </tr>
                  ))}
                </Table>
              </>
            )}
          </Card>

          {pendingAdv.length ? (
            <Card flush title="Advances" description="Cash advances your team asked for before fieldwork.">
              <ul className="divide-y divide-slate-100">
                {pendingAdv.map((a) => {
                  const d = daysSince(a.createdAt, t);
                  const job = a.jobCodeId ? jobs.get(a.jobCodeId) : null;
                  return (
                    <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 sm:px-5">
                      <span className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600 sm:flex" aria-hidden="true">
                        <Wallet className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1 basis-48">
                        <div className="font-medium text-slate-900">{names.get(a.claimantId)?.name}</div>
                        <div className="truncate text-sm text-slate-600">{a.reason}</div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {job ? `${job.code} · ` : ""}Asked {fmtDate(a.createdAt)} · waiting <Waiting days={d} />
                        </div>
                      </div>
                      <div className="num ml-auto font-semibold text-slate-900">{rm(a.amount)}</div>
                      <LinkButton size="sm" variant="secondary" href={`/approvals/advances/${a.id}`}>
                        Review
                      </LinkButton>
                    </li>
                  );
                })}
              </ul>
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}
