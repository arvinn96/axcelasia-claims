import { and, eq } from "drizzle-orm";
import type { DB } from "@/db";
import { jobCodeMembers, users } from "@/db/schema";
import { today } from "@/lib/dates";
import { round2, sum } from "@/lib/money";
import { getSetting } from "@/lib/settings";
import {
  ageDays,
  ageingBucket,
  computeBillable,
  costWarning,
  jobsWithClient,
  marginOnExpenses,
  recoveryRate,
  type Basis,
} from "./billing";

export type RecoveryRow = {
  jobId: number;
  code: string;
  jobName: string;
  clientId: number;
  clientName: string;
  streamId: number;
  streamName: string;
  leadIds: number[];
  leadNames: string[];
  basis: Basis;
  fee: number | null;
  cost: number;
  billable: number;
  billed: number;
  stillToBill: number;
  notRecoverable: number;
  rate: number | null;
  margin: number;
  warning: boolean;
};

/** Recovery rows. `onlyJobIds` limits the result (an engagement lead sees only their own job codes). */
export async function recoveryRows(db: DB, onlyJobIds?: number[]): Promise<{ rows: RecoveryRow[]; ageing: number[] }> {
  const jobs = (await jobsWithClient(db)).filter((j) => !onlyJobIds || onlyJobIds.includes(j.job.id));
  const userName = new Map((await db.select().from(users)).map((u) => [u.id, u.name]));
  const leadRows = await db.select().from(jobCodeMembers).where(eq(jobCodeMembers.role, "lead"));
  const t = today();
  const rows: RecoveryRow[] = [];
  const ageing = [0, 0, 0, 0];
  for (const j of jobs) {
    const b = await computeBillable(db, j.job.id);
    if (b.cost <= 0) continue;
    const pct = await getSetting(db, "cost_warning_percent", { jobCodeId: j.job.id, clientId: j.clientId });
    rows.push({
      jobId: j.job.id,
      code: j.job.code,
      jobName: j.job.name,
      clientId: j.clientId,
      clientName: j.clientName,
      streamId: j.job.streamId,
      streamName: j.streamName,
      leadIds: leadRows.filter((m) => m.jobCodeId === j.job.id).map((m) => m.userId),
      leadNames: leadRows.filter((m) => m.jobCodeId === j.job.id).map((m) => userName.get(m.userId) ?? "Unknown"),
      basis: b.basis,
      fee: j.job.engagementFee,
      cost: b.cost,
      billable: b.billable,
      billed: b.billed,
      stillToBill: b.stillToBill,
      notRecoverable: b.notRecoverable,
      rate: recoveryRate(b.billed, b.cost),
      margin: marginOnExpenses(b.billed, b.cost),
      warning: costWarning(b.basis, b.cost, b.billable, pct),
    });
    for (const l of b.readyLines) ageing[ageingBucket(ageDays(l.claimDecidedAt, t))] = round2(ageing[ageingBucket(ageDays(l.claimDecidedAt, t))] + l.amountApproved);
  }
  return { rows, ageing };
}

export type Rollup = { key: string; label: string; jobs: number; fee: number; cost: number; billable: number; billed: number; stillToBill: number; notRecoverable: number; rate: number | null; margin: number };

/** Roll recovery rows up by any key (a row can belong to several groups, e.g. a job with two engagement leads). Pure. */
export function rollupRows(rows: RecoveryRow[], keysOf: (r: RecoveryRow) => Array<{ key: string; label: string }>): Rollup[] {
  const m = new Map<string, { label: string; rs: RecoveryRow[] }>();
  for (const r of rows)
    for (const k of keysOf(r)) {
      const g = m.get(k.key) ?? { label: k.label, rs: [] };
      g.rs.push(r);
      m.set(k.key, g);
    }
  return [...m.entries()]
    .map(([key, { label, rs }]) => {
      const cost = sum(rs.map((r) => r.cost));
      const billed = sum(rs.map((r) => r.billed));
      return {
        key,
        label,
        jobs: rs.length,
        fee: sum(rs.map((r) => r.fee)),
        cost,
        billable: sum(rs.map((r) => r.billable)),
        billed,
        stillToBill: sum(rs.map((r) => r.stillToBill)),
        notRecoverable: sum(rs.map((r) => r.notRecoverable)),
        rate: recoveryRate(billed, cost),
        margin: marginOnExpenses(billed, cost),
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

export const rollupByStream = (rows: RecoveryRow[]) => rollupRows(rows, (r) => [{ key: String(r.streamId), label: `${r.clientName} › ${r.streamName}` }]);
export const rollupByLead = (rows: RecoveryRow[]) =>
  rollupRows(rows, (r) => (r.leadIds.length ? r.leadIds.map((id, i) => ({ key: String(id), label: r.leadNames[i] })) : [{ key: "none", label: "No engagement lead" }]));

export type ClientRollup = { clientId: number; clientName: string; jobs: number; fee: number; cost: number; billable: number; billed: number; stillToBill: number; notRecoverable: number; rate: number | null; margin: number };

export function rollupByClient(rows: RecoveryRow[]): ClientRollup[] {
  const m = new Map<number, RecoveryRow[]>();
  for (const r of rows) m.set(r.clientId, [...(m.get(r.clientId) ?? []), r]);
  return [...m.entries()].map(([clientId, rs]) => {
    const cost = sum(rs.map((r) => r.cost));
    const billed = sum(rs.map((r) => r.billed));
    return {
      clientId,
      clientName: rs[0].clientName,
      jobs: rs.length,
      fee: sum(rs.map((r) => r.fee)),
      cost,
      billable: sum(rs.map((r) => r.billable)),
      billed,
      stillToBill: sum(rs.map((r) => r.stillToBill)),
      notRecoverable: sum(rs.map((r) => r.notRecoverable)),
      rate: recoveryRate(billed, cost),
      margin: marginOnExpenses(billed, cost),
    };
  });
}
