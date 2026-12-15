import { eq } from "drizzle-orm";
import type { DB } from "@/db";
import { jobRuns } from "@/db/schema";
import { today } from "@/lib/dates";
import { closeReminders, approverReminders, retentionCleanup } from "./reminders";
import { dailyFinanceSummary, costWarnings } from "@/lib/finance/jobs";

/** Daily jobs. Each runs once per day, after 7am Malaysia time. Add new jobs here. */
export const DAILY_JOBS: Record<string, { label: string; run: (db: DB) => Promise<string> }> = {
  close_reminders: { label: "Job code closing reminders to staff", run: closeReminders },
  approver_reminders: { label: "Reminders to approvers", run: approverReminders },
  finance_summary: { label: "Daily summary email to finance", run: dailyFinanceSummary },
  cost_warnings: { label: "Cost warnings to engagement leads", run: costWarnings },
  upload_retention: { label: "Delete unused uploads after the retention period", run: retentionCleanup },
};

function malaysiaHour(): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kuala_Lumpur", hour: "2-digit", hour12: false }).format(new Date()));
}

let running = false;

/** Run every daily job that has not run today. Called every few minutes by the server. */
export async function runDueJobs(db: DB, opts: { force?: boolean } = {}): Promise<Array<{ job: string; result: string }>> {
  if (running) return [];
  if (!opts.force && malaysiaHour() < 7) return [];
  running = true;
  const out: Array<{ job: string; result: string }> = [];
  try {
    const t = today();
    for (const [job, def] of Object.entries(DAILY_JOBS)) {
      const [row] = await db.select().from(jobRuns).where(eq(jobRuns.job, job));
      if (!opts.force && row && row.lastRunOn >= t) continue;
      let result: string;
      try {
        result = await def.run(db);
      } catch (e) {
        result = "failed: " + (e instanceof Error ? e.message : String(e)).slice(0, 300);
      }
      if (row) await db.update(jobRuns).set({ lastRunOn: t, lastResult: result, updatedAt: new Date() }).where(eq(jobRuns.job, job));
      else await db.insert(jobRuns).values({ job, lastRunOn: t, lastResult: result });
      out.push({ job, result });
    }
  } finally {
    running = false;
  }
  return out;
}
