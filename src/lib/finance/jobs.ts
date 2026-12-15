import { and, eq, inArray } from "drizzle-orm";
import type { DB } from "@/db";
import { claimLines, claims, jobCodeMembers, jobCodes, users } from "@/db/schema";
import { notify } from "@/lib/audit";
import { today } from "@/lib/dates";
import { notifyWithActions } from "@/lib/email-actions";
import { firstTime } from "@/lib/jobs/reminders";
import { appUrl } from "@/lib/microsoft/config";
import { getSetting } from "@/lib/settings";
import { ageDays, computeBillable, costWarning, jobsWithClient } from "./billing";
import { groupApprovedByJob, summaryMessage, type ApprovedClaimRow } from "./summary-grouping";

/**
 * Daily finance jobs. Owned by the approvals-and-finance module; registered in src/lib/jobs/scheduler.ts.
 * B10: one email per finance user summarising, per job code, the claims approved since the last summary.
 * B12: warn the engagement lead when cost reaches the warning % of billable under the percent-of-fee basis.
 */
export async function dailyFinanceSummary(db: DB): Promise<string> {
  const t = today();
  // Claims approved (or paid) that still have lines waiting to be billed.
  const rows = await db
    .select({ c: claims, j: jobCodes })
    .from(claims)
    .innerJoin(jobCodes, eq(jobCodes.id, claims.jobCodeId))
    .innerJoin(claimLines, eq(claimLines.claimId, claims.id))
    .where(and(inArray(claims.status, ["approved", "processed"]), eq(claimLines.billingStatus, "ready")));
  const unique = new Map(rows.map((r) => [r.c.id, r]));
  const finance = await db.select().from(users).where(and(eq(users.isFinance, true), eq(users.active, true)));
  let sent = 0;
  for (const f of finance) {
    const fresh: ApprovedClaimRow[] = [];
    for (const { c, j } of unique.values()) {
      // One key per finance user and approval: a claim is only ever summarised once for each person.
      const stamp = c.decidedAt ? c.decidedAt.getTime() : 0;
      if (!(await firstTime(db, `finsum:${f.id}:${c.id}:${stamp}`))) continue;
      fresh.push({ jobCode: j.code, claimNo: c.claimNo, total: c.totalApproved ?? 0, ageDays: ageDays(c.decidedAt, t) });
    }
    if (!fresh.length) continue;
    await notifyWithActions(db, f.id, summaryMessage(groupApprovedByJob(fresh)), "/finance", [{ label: "Ready to bill", url: `${appUrl()}/finance`, kind: "primary" }]);
    sent++;
  }
  return `${sent} finance summary email${sent === 1 ? "" : "s"}`;
}

/** B12: tell the engagement lead(s) once per job and threshold when cost reaches the warning % of billable. */
export async function costWarnings(db: DB): Promise<string> {
  const jobs = (await jobsWithClient(db)).filter((r) => r.job.status === "active" && r.job.billingBasis === "percent_fee");
  let sent = 0;
  for (const { job: j, clientId } of jobs) {
    const b = await computeBillable(db, j.id);
    const pct = await getSetting(db, "cost_warning_percent", { jobCodeId: j.id, clientId });
    if (!costWarning(b.basis, b.cost, b.billable, pct)) continue;
    const leads = await db.select().from(jobCodeMembers).where(and(eq(jobCodeMembers.jobCodeId, j.id), eq(jobCodeMembers.role, "lead")));
    if (!leads.length) continue;
    if (!(await firstTime(db, `costwarn:${j.id}:${pct}`))) continue;
    const used = b.billable > 0 ? Math.round((b.cost / b.billable) * 1000) / 10 : 0;
    for (const l of leads)
      await notify(db, l.userId, `Expenses on ${j.code} have reached ${used}% of what can be billed to the client (RM ${b.cost.toFixed(2)} of RM ${b.billable.toFixed(2)}; warning level ${pct}%). Further expenses may not be recoverable.`, `/finance/recovery/${j.id}`);
    sent += leads.length;
  }
  return `${sent} cost warning${sent === 1 ? "" : "s"} sent`;
}
