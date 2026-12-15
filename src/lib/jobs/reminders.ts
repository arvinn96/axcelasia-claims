import { and, eq, inArray, isNull, lt, or } from "drizzle-orm";
import type { DB } from "@/db";
import { attachments, claims, jobCodeMembers, jobCodes, publicHolidays, sentReminders, users } from "@/db/schema";
import { notify, audit } from "@/lib/audit";
import { getSetting } from "@/lib/settings";
import { today, daysBetween, fmtDate } from "@/lib/dates";
import { closeDate, jobPhase } from "@/lib/jobcodes";
import { approverIdsForClaim } from "@/lib/approvers";
import { workingDaysBetween } from "./working-days";

/** Insert a reminder key; returns false if it was already sent. */
export async function firstTime(db: DB, key: string): Promise<boolean> {
  const rows = await db.insert(sentReminders).values({ key }).onConflictDoNothing().returning({ id: sentReminders.id });
  return rows.length > 0;
}

/** B2: tell members of a job code N days (setting) before it closes. */
export async function closeReminders(db: DB): Promise<string> {
  const t = today();
  const jobs = await db.select().from(jobCodes).where(eq(jobCodes.status, "active"));
  let sent = 0;
  for (const j of jobs) {
    const phase = jobPhase(j, t);
    if (phase !== "active" && phase !== "buffer") continue;
    const days = await getSetting(db, "close_reminder_days", { jobCodeId: j.id });
    const left = daysBetween(t, closeDate(j));
    if (left < 0 || left > days) continue;
    const members = await db.select().from(jobCodeMembers).where(eq(jobCodeMembers.jobCodeId, j.id));
    for (const m of members) {
      if (!(await firstTime(db, `close:${j.id}:${closeDate(j)}:${m.userId}`))) continue;
      await notify(db, m.userId, `Job code ${j.code} closes for claims on ${fmtDate(closeDate(j))} (${left} day${left === 1 ? "" : "s"} left). Submit any remaining claims before then.`, "/claims/new");
      sent++;
    }
  }
  return `${sent} close reminders`;
}

/** B3: remind approvers of claims waiting more than N working days (setting); again every N working days. */
export async function approverReminders(db: DB): Promise<string> {
  const t = today();
  const holidays = new Set((await db.select({ d: publicHolidays.date }).from(publicHolidays)).map((h) => h.d));
  const waiting = await db.select().from(claims).where(eq(claims.status, "with_approver"));
  let sent = 0;
  for (const c of waiting) {
    if (!c.submittedAt) continue;
    const n = await getSetting(db, "approver_reminder_days", { jobCodeId: c.jobCodeId });
    if (n <= 0) continue;
    const submitted = new Date(c.submittedAt.getTime() + 8 * 3600e3).toISOString().slice(0, 10);
    const waited = workingDaysBetween(submitted, t, holidays);
    if (waited < n) continue;
    const bucket = Math.floor(waited / n);
    const [claimant] = await db.select().from(users).where(eq(users.id, c.claimantId));
    for (const id of await approverIdsForClaim(db, c)) {
      if (!(await firstTime(db, `approve:${c.id}:${id}:${bucket}`))) continue;
      await notify(db, id, `Reminder: claim ${c.claimNo} from ${claimant?.name ?? "a colleague"} has been waiting for your approval for ${waited} working days.`, `/approvals/${c.id}`);
      sent++;
    }
  }
  return `${sent} approver reminders`;
}

/** B22: delete unused uploads (never attached to a claim line) older than the retention period. */
export async function retentionCleanup(db: DB): Promise<string> {
  const days = await getSetting(db, "upload_retention_days");
  const cutoff = new Date(Date.now() - days * 864e5);
  const old = await db
    .select()
    .from(attachments)
    .where(and(isNull(attachments.claimLineId), or(and(eq(attachments.status, "unsorted"), isNull(attachments.claimId)), eq(attachments.status, "set_aside")), lt(attachments.createdAt, cutoff)));
  for (const a of old) {
    await import("@/lib/storage").then(({ deleteStored }) => deleteStored(a.filePath)).catch(() => {});
  }
  if (old.length) {
    await db.delete(attachments).where(inArray(attachments.id, old.map((a) => a.id)));
    await audit(db, null, "attachment", null, "retention_delete", undefined, { count: old.length, olderThanDays: days, files: old.map((a) => a.fileName) });
  }
  return `${old.length} unused uploads deleted`;
}
