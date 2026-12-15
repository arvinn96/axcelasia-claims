import { eq, inArray } from "drizzle-orm";
import type { DB } from "@/db";
import { attachments, billingEntries, clients, jobCodes, streams, users } from "@/db/schema";
import { today } from "@/lib/dates";
import { round2, sum } from "@/lib/money";
import { computeBillable, clientRate, marginOnExpenses, recoveryRate, type BillableLine } from "./billing";

export async function projectSummary(db: DB, jobId: number) {
  const [row] = await db
    .select({ job: jobCodes, client: clients.name, stream: streams.name })
    .from(jobCodes)
    .innerJoin(streams, eq(streams.id, jobCodes.streamId))
    .innerJoin(clients, eq(clients.id, streams.clientId))
    .where(eq(jobCodes.id, jobId));
  if (!row) return null;
  const b = await computeBillable(db, jobId);
  const names = new Map((await db.select().from(users)).map((u) => [u.id, u.name]));
  const entries = await db.select().from(billingEntries).where(eq(billingEntries.jobCodeId, jobId)).orderBy(billingEntries.invoiceDate, billingEntries.id);

  const byCategory = new Map<string, { cost: number; billable: number }>();
  const byStaff = new Map<string, number>();
  for (const l of b.lines) {
    const c = byCategory.get(l.categoryName) ?? { cost: 0, billable: 0 };
    byCategory.set(l.categoryName, { cost: round2(c.cost + l.amountApproved), billable: round2(c.billable + l.billable) });
    const n = names.get(l.claimantId) ?? "Unknown";
    byStaff.set(n, round2((byStaff.get(n) ?? 0) + l.amountApproved));
  }

  const ids = b.lines.map((l) => l.id);
  const files = ids.length ? await db.select().from(attachments).where(inArray(attachments.claimLineId, ids)) : [];
  const receipts = new Map<number, Array<{ id: number; fileName: string }>>();
  for (const f of files) if (f.claimLineId) receipts.set(f.claimLineId, [...(receipts.get(f.claimLineId) ?? []), { id: f.id, fileName: f.fileName }]);

  // Client rates used (one per category present on the job)
  const rates: Array<{ category: string; text: string }> = [];
  if (row.job.billingBasis === "itemised") {
    const seen = new Set<number>();
    for (const l of b.lines) {
      if (seen.has(l.categoryId)) continue;
      seen.add(l.categoryId);
      const cr = await clientRate(db, row.job, l.categoryId, l.expenseDate);
      rates.push({
        category: l.categoryName,
        text: cr ? (cr.rate !== null ? `RM ${cr.rate.toFixed(2)} per ${l.unit === "days" ? "day" : "km"}` : `Actual cost plus ${cr.markupPercent}%`) : "Actual cost",
      });
    }
  }
  return {
    job: row.job,
    client: row.client,
    stream: row.stream,
    b,
    names,
    entries,
    byCategory: [...byCategory.entries()].map(([name, v]) => ({ name, ...v })),
    byStaff: [...byStaff.entries()].map(([name, cost]) => ({ name, cost })),
    receipts,
    rates,
    recovery: recoveryRate(b.billed, b.cost),
    margin: marginOnExpenses(b.billed, b.cost),
    asOf: today(),
    totalLines: sum(b.lines.map((l: BillableLine) => l.amountApproved)),
  };
}
