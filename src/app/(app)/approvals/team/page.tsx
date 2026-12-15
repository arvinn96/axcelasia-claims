import { and, desc, eq, inArray, lte, ne } from "drizzle-orm";
import { ChevronRight, Users } from "lucide-react";
import Link from "next/link";
import { getDb } from "@/db";
import { claimLines, claims, expenseCategories, policyRules, policyVersions, users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { today } from "@/lib/dates";
import { fmtDate } from "@/lib/dates";
import { rm, round2, sum } from "@/lib/money";
import { initials, plural } from "@/lib/finance/display";
import { timeStamp } from "@/lib/finance/common";
import { Badge, Card, ClaimStatusBadge, EmptyState, LinkButton, PageHeader, Stat, StatGrid, Table, Td } from "@/components/ui";
import { Meter } from "../../finance/_components/Meter";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export default async function TeamPage() {
  const user = await requireUser();
  const db = await getDb();
  const reports = await db.select().from(users).where(eq(users.reportsToId, user.id)).orderBy(users.name);
  const ids = reports.map((r) => r.id);
  const t = today();
  const year = t.slice(0, 4);
  const month = t.slice(0, 7);

  // Drafts are private to the claimant until submitted, so they are never loaded here (lists, counts and balances).
  const teamClaims = ids.length ? await db.select().from(claims).where(and(inArray(claims.claimantId, ids), ne(claims.status, "draft"))).orderBy(desc(claims.createdAt)) : [];
  const benefitCats = await db.select().from(expenseCategories).where(eq(expenseCategories.kind, "benefit")).orderBy(expenseCategories.sortOrder);
  const [pv] = await db.select().from(policyVersions).where(and(eq(policyVersions.status, "published"), lte(policyVersions.effectiveFrom, t))).orderBy(desc(policyVersions.effectiveFrom)).limit(1);
  const rules = pv ? await db.select().from(policyRules).where(eq(policyRules.policyVersionId, pv.id)) : [];
  const claimIds = teamClaims.map((c) => c.id);
  const lines = claimIds.length ? await db.select().from(claimLines).where(inArray(claimLines.claimId, claimIds)) : [];
  const claimById = new Map(teamClaims.map((c) => [c.id, c]));
  const counted = new Set(["submitted", "with_approver", "approved", "processed"]);

  function used(userId: number, categoryId: number, prefix: string) {
    let total = 0;
    for (const l of lines) {
      const c = claimById.get(l.claimId);
      if (!c || c.claimantId !== userId || l.categoryId !== categoryId || !counted.has(c.status) || l.lineStatus === "rejected") continue;
      if (!l.expenseDate.startsWith(prefix)) continue;
      total += l.amountApproved ?? l.amountClaimable;
    }
    return round2(total);
  }

  const people = reports.map((r) => {
    const mine = teamClaims.filter((c) => c.claimantId === r.id);
    const usage = benefitCats
      .map((cat) => {
        const rs = rules.filter((x) => x.categoryId === cat.id && (x.grade === null || x.grade === r.grade));
        const yr = rs.find((x) => x.ruleType === "cap_per_year");
        const mo = rs.find((x) => x.ruleType === "cap_per_month");
        return {
          cat,
          yr: yr && yr.amount !== null ? { used: used(r.id, cat.id, year), limit: yr.amount } : null,
          mo: mo && mo.amount !== null ? { used: used(r.id, cat.id, month), limit: mo.amount } : null,
        };
      })
      .filter((u) => u.yr || u.mo);
    const reached = usage.filter((u) => (u.yr && u.yr.used >= u.yr.limit) || (u.mo && u.mo.used >= u.mo.limit)).length;
    const waiting = mine.filter((c) => c.status === "with_approver" || c.status === "submitted");
    const approvedYear = sum(mine.filter((c) => (c.status === "approved" || c.status === "processed") && timeStamp(c.decidedAt).startsWith(year)).map((c) => c.totalApproved));
    return { r, mine, usage, reached, waiting, approvedYear };
  });

  return (
    <div>
      <PageHeader back={{ href: "/approvals", label: "Back to waiting for me" }} title="My team" subtitle="Your direct reports: their claims and how much of each staff benefit they have used." />
      {!reports.length ? (
        <EmptyState icon={Users} title="Nobody reports to you" action={<LinkButton variant="secondary" href="/approvals">Back to waiting for me</LinkButton>}>
          When an administrator sets you as someone&apos;s line manager, they appear here with their claims and benefit use.
        </EmptyState>
      ) : (
        <>
          <StatGrid cols={4}>
            <Stat label="Team members" value={reports.length} />
            <Stat
              label="Waiting for a decision"
              value={people.reduce((a, p) => a + p.waiting.length, 0)}
              href="/approvals"
              tone={people.some((p) => p.waiting.length) ? "attention" : "default"}
              hint="Claims submitted by your team"
            />
            <Stat label={`Approved in ${year}`} value={rm(sum(people.map((p) => p.approvedYear)))} hint="Claims approved or paid" />
            <Stat label="Benefit limits reached" value={people.reduce((a, p) => a + p.reached, 0)} hint={`This month or ${year}`} />
          </StatGrid>

          {people.map(({ r, mine, usage, reached, waiting }) => (
            <Card
              key={r.id}
              flush
              title={
                <span className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700 ring-1 ring-brand-100" aria-hidden="true">
                    {initials(r.name)}
                  </span>
                  <span className="min-w-0">
                    <span className="block">{r.name}</span>
                    <span className="block text-sm font-normal text-slate-500">{r.title ?? "Staff"}</span>
                  </span>
                </span>
              }
              actions={
                <span className="flex flex-wrap items-center gap-1.5">
                  {waiting.length ? <Badge color="blue" dot>{waiting.length} waiting</Badge> : null}
                  {reached ? <Badge color="amber" dot>{plural(reached, "limit")} reached</Badge> : null}
                </span>
              }
            >
              <div className="grid lg:grid-cols-[20rem_minmax(0,1fr)]">
                <div className="border-b border-slate-100 p-5 lg:border-b-0 lg:border-r">
                  <h3 className="text-sm font-semibold text-slate-900">Benefits used</h3>
                  <p className="mb-4 text-xs text-slate-500">
                    Submitted and approved claims, {MONTHS[Number(month.slice(5)) - 1]} and {year}.
                  </p>
                  {usage.length ? (
                    <div className="space-y-4">
                      {usage.map(({ cat, yr, mo }) => (
                        <div key={cat.id}>
                          <div className="mb-2 text-sm font-medium text-slate-800">{cat.name}</div>
                          <div className="space-y-2.5">
                            {mo ? <Meter label="This month" used={mo.used} limit={mo.limit} detail={<>{rm(mo.used)} <span className="text-slate-400">of {rm(mo.limit)}</span></>} /> : null}
                            {yr ? <Meter label={`In ${year}`} used={yr.used} limit={yr.limit} detail={<>{rm(yr.used)} <span className="text-slate-400">of {rm(yr.limit)}</span></>} /> : null}
                            {(mo && mo.used >= mo.limit) || (yr && yr.used >= yr.limit) ? <Badge color="amber">Limit reached</Badge> : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-slate-500">No benefit limits apply to this grade.</p>
                  )}
                </div>
                <div className="min-w-0">
                  {mine.length ? (
                    <>
                      <ul className="divide-y divide-slate-100 sm:hidden">
                        {mine.map((c) => (
                          <li key={c.id}>
                            <Link href={`/approvals/${c.id}`} className="flex items-center gap-3 px-4 py-3 active:bg-slate-50">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-3">
                                  <span className="truncate font-medium text-slate-900">{c.title ?? c.claimNo}</span>
                                  <span className="num shrink-0 text-sm font-medium">{rm(c.totalApproved ?? c.totalRequested)}</span>
                                </div>
                                <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                                  <ClaimStatusBadge status={c.status} />
                                  <span>
                                    {c.claimNo} · {fmtDate(c.submittedAt)}
                                  </span>
                                </div>
                              </div>
                              <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                            </Link>
                          </li>
                        ))}
                      </ul>
                      <Table className="hidden sm:block" head={["Claim", "Status", { label: "Submitted", className: "hidden xl:table-cell" }, { label: "Amount", align: "right" }, ""]}>
                        {mine.map((c) => (
                          <tr key={c.id}>
                            <Td>
                              <div className="font-medium text-slate-900">{c.claimNo}</div>
                              <div className="mt-0.5 max-w-[15rem] truncate text-xs text-slate-500">{c.title ?? "–"}</div>
                            </Td>
                            <Td className="whitespace-nowrap">
                              <ClaimStatusBadge status={c.status} />
                            </Td>
                            <Td className="hidden whitespace-nowrap xl:table-cell">{fmtDate(c.submittedAt)}</Td>
                            <Td num>
                              <span className="font-medium text-slate-900">{rm(c.totalApproved ?? c.totalRequested)}</span>
                              <div className="mt-0.5 text-xs text-slate-500">{c.totalApproved !== null ? "Approved" : "Requested"}</div>
                            </Td>
                            <Td className="w-px text-right">
                              <LinkButton size="sm" variant={c.status === "with_approver" ? "secondary" : "ghost"} href={`/approvals/${c.id}`}>
                                {c.status === "with_approver" ? "Review" : "Open"}
                              </LinkButton>
                            </Td>
                          </tr>
                        ))}
                      </Table>
                    </>
                  ) : (
                    <div className="flex h-full min-h-32 items-center justify-center p-6 text-center text-sm text-slate-500">
                      {r.name.split(" ")[0]} has not submitted any claims yet.
                    </div>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </>
      )}
    </div>
  );
}
