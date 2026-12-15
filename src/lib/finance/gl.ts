import { and, eq, inArray, isNull } from "drizzle-orm";
import type { DB } from "@/db";
import { claimLines, claims, expenseCategories, glAccounts, jobCodes, users } from "@/db/schema";

export type GlLine = {
  lineId: number;
  claimNo: string;
  expenseDate: string;
  category: string;
  description: string | null;
  amount: number;
  glAccountId: number | null;
  glCode: string | null;
  glActive: boolean | null;
  jobCode: string | null;
  staff: string;
};

export async function glCandidates(db: DB): Promise<{ ok: GlLine[]; blocking: Array<GlLine & { reason: string }> }> {
  const rows = await db
    .select({ l: claimLines, c: claims, cat: expenseCategories, gl: glAccounts, job: jobCodes, u: users })
    .from(claimLines)
    .innerJoin(claims, eq(claims.id, claimLines.claimId))
    .innerJoin(expenseCategories, eq(expenseCategories.id, claimLines.categoryId))
    .innerJoin(users, eq(users.id, claims.claimantId))
    .leftJoin(glAccounts, eq(glAccounts.id, claimLines.glAccountId))
    .leftJoin(jobCodes, eq(jobCodes.id, claims.jobCodeId))
    .where(and(inArray(claims.status, ["approved", "processed"]), eq(claimLines.lineStatus, "approved"), isNull(claimLines.exportBatchId)))
    .orderBy(claims.claimNo, claimLines.id);
  const ok: GlLine[] = [];
  const blocking: Array<GlLine & { reason: string }> = [];
  for (const r of rows) {
    const g: GlLine = {
      lineId: r.l.id,
      claimNo: r.c.claimNo,
      expenseDate: r.l.expenseDate,
      category: r.cat.name,
      description: r.l.description,
      amount: r.l.amountApproved ?? 0,
      glAccountId: r.l.glAccountId,
      glCode: r.gl?.code ?? null,
      glActive: r.gl?.active ?? null,
      jobCode: r.job?.code ?? null,
      staff: r.u.name,
    };
    if (!r.l.glAccountId) blocking.push({ ...g, reason: "No GL account is set on this line." });
    else if (!r.gl) blocking.push({ ...g, reason: "The GL account no longer exists." });
    else if (!r.gl.active) blocking.push({ ...g, reason: `GL account ${r.gl.code} is inactive.` });
    else ok.push(g);
  }
  return { ok, blocking };
}
