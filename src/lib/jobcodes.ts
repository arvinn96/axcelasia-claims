import { and, eq, inArray } from "drizzle-orm";
import type { DB } from "@/db";
import { jobCodeMembers, jobCodes, type JobCode, type User } from "@/db/schema";
import { addDays, fmtDate, today } from "./dates";

export type JobPhase = "draft" | "active" | "buffer" | "closed" | "not_started";

export function closeDate(job: Pick<JobCode, "endDate" | "bufferDays">): string {
  return addDays(job.endDate, job.bufferDays);
}

/**
 * draft: being set up, nobody can claim
 * not_started: active but before start date
 * active: between start and end date
 * buffer: after end date, on or before close date (end + buffer)
 * closed: after close date
 */
export function jobPhase(job: Pick<JobCode, "status" | "startDate" | "endDate" | "bufferDays">, on: string = today()): JobPhase {
  if (job.status === "draft") return "draft";
  if (on < job.startDate) return "not_started";
  if (on <= job.endDate) return "active";
  if (on <= closeDate(job)) return "buffer";
  return "closed";
}

export const PHASE_LABEL: Record<JobPhase, string> = {
  draft: "Draft",
  not_started: "Not started",
  active: "Active",
  buffer: "In buffer",
  closed: "Closed",
};

/** Hard rule: may a claim line with this expense date be submitted against this job today? */
export function checkJobWindow(
  job: Pick<JobCode, "status" | "startDate" | "endDate" | "bufferDays" | "code">,
  expenseDate: string,
  on: string = today(),
): { ok: true } | { ok: false; reason: string } {
  const phase = jobPhase(job, on);
  if (phase === "draft") return { ok: false, reason: `Job code ${job.code} is still in draft.` };
  if (phase === "closed") return { ok: false, reason: `Job code ${job.code} closed on ${fmtDate(closeDate(job))}.` };
  if (expenseDate < job.startDate || expenseDate > job.endDate)
    return { ok: false, reason: `${fmtDate(expenseDate)} is outside the project period of ${job.code} (${fmtDate(job.startDate)} to ${fmtDate(job.endDate)}).` };
  return { ok: true };
}

export async function membershipRole(db: DB, userId: number, jobCodeId: number) {
  const [m] = await db
    .select()
    .from(jobCodeMembers)
    .where(and(eq(jobCodeMembers.userId, userId), eq(jobCodeMembers.jobCodeId, jobCodeId)));
  return m?.role ?? null;
}

/** Job codes the user belongs to (any role). */
export async function myJobCodes(db: DB, userId: number): Promise<JobCode[]> {
  const rows = await db.select({ jobCodeId: jobCodeMembers.jobCodeId }).from(jobCodeMembers).where(eq(jobCodeMembers.userId, userId));
  if (!rows.length) return [];
  return db.select().from(jobCodes).where(inArray(jobCodes.id, rows.map((r) => r.jobCodeId)));
}

/** Confidential job codes are visible only to their members, finance and administrators. */
export async function canSeeJob(db: DB, user: User, job: JobCode): Promise<boolean> {
  if (!job.confidential || user.isAdmin || user.isFinance) return true;
  return (await membershipRole(db, user.id, job.id)) !== null;
}
