import { round2 } from "@/lib/money";

export type ApprovedClaimRow = { jobCode: string; claimNo: string; total: number; ageDays: number };
export type JobSummaryGroup = { jobCode: string; count: number; total: number; oldestDays: number };

/** Group newly approved claims by job code: how many, how much, and the oldest (days since approval). Pure. */
export function groupApprovedByJob(rows: ApprovedClaimRow[]): JobSummaryGroup[] {
  const m = new Map<string, JobSummaryGroup>();
  for (const r of rows) {
    const g = m.get(r.jobCode) ?? { jobCode: r.jobCode, count: 0, total: 0, oldestDays: 0 };
    g.count += 1;
    g.total = round2(g.total + r.total);
    g.oldestDays = Math.max(g.oldestDays, r.ageDays);
    m.set(r.jobCode, g);
  }
  return [...m.values()].sort((a, b) => a.jobCode.localeCompare(b.jobCode));
}

export function summaryMessage(groups: JobSummaryGroup[]): string {
  const lines = groups.map((g) => `${g.jobCode}: ${g.count} claim${g.count === 1 ? "" : "s"}, RM ${g.total.toFixed(2)}, oldest approved ${g.oldestDays} day${g.oldestDays === 1 ? "" : "s"} ago`);
  const total = round2(groups.reduce((a, g) => a + g.total, 0));
  const n = groups.reduce((a, g) => a + g.count, 0);
  return `Approved since the last summary: ${n} claim${n === 1 ? "" : "s"}, RM ${total.toFixed(2)} in total, ready to bill.\n${lines.join("\n")}`;
}
