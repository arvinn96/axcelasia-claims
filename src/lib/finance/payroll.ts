import { and, eq, gt, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import type { DB } from "@/db";
import { advanceSettlements, claims, jobCodes, type PayrollItem, type PayrollRun, users } from "@/db/schema";
import { addDays } from "@/lib/dates";
import { round2, sum } from "@/lib/money";
import { toCsv } from "./csv";
import { isRealDate, parseId, UserError } from "./common";

export type PayrollPeriod = { start: string | null; end: string | null };

export function payrollPeriod(start: unknown, end: unknown): PayrollPeriod {
  const from = typeof start === "string" && start.trim() ? start.trim() : null;
  const through = typeof end === "string" && end.trim() ? end.trim() : null;
  if ((from && !isRealDate(from)) || (through && !isRealDate(through))) throw new UserError("Enter a valid approval date range.");
  if (from && through && from > through) throw new UserError("The approval end date cannot precede the start date.");
  return { start: from, end: through };
}

export function payrollIds(values: unknown[]): number[] {
  const ids = values.map(parseId);
  if (!ids.length || ids.some((id) => id === null)) throw new UserError("Select at least one valid claim.");
  return [...new Set(ids as number[])];
}

export function payrollDay(value: string): string {
  return new Date(Date.parse(value) + 8 * 3600e3).toISOString().slice(0, 10);
}

export function payrollRef(id: number): string {
  return `PAY-${String(id).padStart(5, "0")}`;
}

export const payrollTotal = (items: PayrollItem[]) => sum(items.map((item) => item.net));

export async function payrollItems(db: DB, period: PayrollPeriod, opts: { ids?: number[]; lock?: boolean } = {}): Promise<PayrollItem[]> {
  const query = db.select({
    claimId: claims.id,
    claimantId: claims.claimantId,
    claimNo: claims.claimNo,
    employeeNo: users.employeeNo,
    staff: users.name,
    jobCode: jobCodes.code,
    approvedAt: claims.decidedAt,
    approved: claims.totalApproved,
  }).from(claims)
    .innerJoin(users, eq(claims.claimantId, users.id))
    .leftJoin(jobCodes, eq(claims.jobCodeId, jobCodes.id))
    .where(and(
      eq(claims.status, "approved"),
      isNull(claims.payrollRunId),
      gt(claims.totalApproved, 0),
      period.start ? gte(claims.decidedAt, new Date(`${period.start}T00:00:00+08:00`)) : undefined,
      period.end ? lt(claims.decidedAt, new Date(`${addDays(period.end, 1)}T00:00:00+08:00`)) : undefined,
      opts.ids ? inArray(claims.id, opts.ids) : undefined,
    )).orderBy(claims.id);
  const rows = await (opts.lock ? query.for("update", { of: claims }) : query);
  if (!rows.length) return [];
  const offsets = await db.select({
    claimId: advanceSettlements.claimId,
    total: sql<string>`sum(${advanceSettlements.amount})`,
  }).from(advanceSettlements).where(inArray(advanceSettlements.claimId, rows.map((row) => row.claimId)))
    .groupBy(advanceSettlements.claimId);
  const byClaim = new Map(offsets.map((row) => [row.claimId, round2(Number(row.total))]));
  return rows.map((row) => {
    const approved = row.approved ?? 0;
    const advanceOffset = byClaim.get(row.claimId) ?? 0;
    return { ...row, approvedAt: row.approvedAt?.toISOString() ?? null, approved, advanceOffset, net: round2(Math.max(0, approved - advanceOffset)) };
  }).sort((a, b) => (a.approvedAt ?? "").localeCompare(b.approvedAt ?? "") || a.claimId - b.claimId);
}

export function payrollCsv(run: PayrollRun): string {
  return toCsv([
    ["Payment run", "Employee number", "Employee", "Claim", "Job code", "Approved on (MYT)", "Approved (RM)", "Advance offset (RM)", "To pay (RM)"],
    ...run.items.map((item) => [
      payrollRef(run.id), item.employeeNo, item.staff, item.claimNo, item.jobCode,
      item.approvedAt ? payrollDay(item.approvedAt) : null,
      item.approved.toFixed(2), item.advanceOffset.toFixed(2), item.net.toFixed(2),
    ]),
  ]);
}

export function canManagePayrollRun(run: Pick<PayrollRun, "createdById">, user: { id: number; isAdmin: boolean }) {
  return user.isAdmin || run.createdById === user.id;
}
