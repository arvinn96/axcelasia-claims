import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { claims, users } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { csvResponse, toCsv } from "@/lib/finance/csv";
import { round2 } from "@/lib/money";
import { reportTimestamp } from "@/lib/timestamps";

/** Approved amounts per staff member, for claims still waiting for payment. */
export async function GET() {
  await requireAdmin();
  const db = await getDb();
  const rows = await db.select({ c: claims, u: users }).from(claims).innerJoin(users, eq(users.id, claims.claimantId)).where(and(eq(claims.status, "approved"), isNull(claims.payrollRunId))).orderBy(users.name, claims.claimNo);
  const generatedAt = reportTimestamp(new Date());
  const by = new Map<number, { u: typeof users.$inferSelect; nos: string[]; total: number; lastApprovedAt: Date | null }>();
  for (const { c, u } of rows) {
    const e = by.get(u.id) ?? { u, nos: [], total: 0, lastApprovedAt: null };
    e.nos.push(c.claimNo);
    e.total = round2(e.total + (c.totalApproved ?? 0));
    if (c.decidedAt && (!e.lastApprovedAt || c.decidedAt > e.lastApprovedAt)) e.lastApprovedAt = c.decidedAt;
    by.set(u.id, e);
  }
  const out: Array<Array<string | number>> = [["Employee no", "Staff member", "Email", "Claims", "Claim numbers", "Approved amount (RM)", "Latest approval (MYT)", "Generated at (MYT)"]];
  let grand = 0;
  for (const e of by.values()) {
    out.push([e.u.employeeNo ?? "", e.u.name, e.u.email ?? "", e.nos.length, e.nos.join(" "), e.total.toFixed(2), reportTimestamp(e.lastApprovedAt), generatedAt]);
    grand = round2(grand + e.total);
  }
  out.push(["", "Total", "", rows.length, "", grand.toFixed(2), "", generatedAt]);
  return csvResponse("approved-amounts-per-staff.csv", toCsv(out));
}
