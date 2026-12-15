import { and, asc, eq, inArray, ne } from "drizzle-orm";
import type { DB } from "@/db";
import { categorySubtypes, claimLines, claims, expenseCategories, users } from "@/db/schema";
import { round2 } from "@/lib/money";
import { calcLine, CalcError } from "./calc";
import { activePolicyVersion, rulesFor } from "./policy";
import { pickGl } from "./gl";
import { today } from "@/lib/dates";
import { expenseDateProblem } from "./validate";

/** Statuses whose lines count towards caps for other claims. */
export const USAGE_STATUSES = ["submitted", "with_approver", "approved", "processed"] as const;

export type LineError = { lineId: number; message: string };

/**
 * Recompute every line of a claim (policy version, rate, caps, GL) and the claim totals.
 * Caps use what the same person has already claimed in other submitted/approved claims, plus earlier lines of this claim.
 * A line that cannot be calculated (e.g. no rate set) is set to RM 0 with the reason in its note and listed in `errors`.
 */
export async function recalcClaim(db: DB, claimId: number): Promise<{ errors: LineError[] }> {
  const [claim] = await db.select().from(claims).where(eq(claims.id, claimId));
  if (!claim) throw new Error("Claim not found");
  const [claimant] = await db.select().from(users).where(eq(users.id, claim.claimantId));
  const lines = await db.select().from(claimLines).where(eq(claimLines.claimId, claimId)).orderBy(asc(claimLines.expenseDate), asc(claimLines.id));
  const cats = new Map((await db.select().from(expenseCategories)).map((c) => [c.id, c]));
  const subs = new Map((await db.select().from(categorySubtypes)).map((s) => [s.id, s]));

  const prior = await db
    .select({
      categoryId: claimLines.categoryId,
      date: claimLines.expenseDate,
      claimable: claimLines.amountClaimable,
      approved: claimLines.amountApproved,
      lineStatus: claimLines.lineStatus,
    })
    .from(claimLines)
    .innerJoin(claims, eq(claims.id, claimLines.claimId))
    .where(and(eq(claims.claimantId, claim.claimantId), ne(claims.id, claimId), inArray(claims.status, [...USAGE_STATUSES])));
  const used: Array<{ categoryId: number; date: string; amount: number }> = prior
    .filter((p) => p.lineStatus !== "rejected")
    .map((p) => ({ categoryId: p.categoryId, date: p.date, amount: p.approved ?? p.claimable }));

  const errors: LineError[] = [];
  let totalRequested = 0;
  let totalClaimable = 0;

  for (const line of lines) {
    const cat = cats.get(line.categoryId);
    const sub = line.subtypeId ? subs.get(line.subtypeId) ?? null : null;
    const patch: Partial<typeof claimLines.$inferInsert> = {};
    try {
      if (!cat) throw new CalcError("Category not found");
      const version = await activePolicyVersion(db, line.expenseDate);
      if (!version) throw new CalcError(`No published claims policy applies on ${line.expenseDate}`);
      const rules = await rulesFor(db, version.id, cat.id, line.subtypeId, claimant?.grade);
      const same = used.filter((u) => u.categoryId === cat.id);
      const usage = {
        day: round2(same.filter((u) => u.date === line.expenseDate).reduce((a, u) => a + u.amount, 0)),
        month: round2(same.filter((u) => u.date.slice(0, 7) === line.expenseDate.slice(0, 7)).reduce((a, u) => a + u.amount, 0)),
        year: round2(same.filter((u) => u.date.slice(0, 4) === line.expenseDate.slice(0, 4)).reduce((a, u) => a + u.amount, 0)),
      };
      const res = calcLine({
        category: { name: cat.name, unit: cat.unit },
        subtypeName: sub?.name ?? null,
        rules,
        quantity: line.quantity,
        amountRequested: line.amountRequested,
        currency: line.currency,
        fxRate: line.fxRate,
        usage,
      });
      patch.unitRate = res.unitRate;
      patch.amountMyr = res.amountMyr;
      patch.amountClaimable = res.amountClaimable;
      patch.calcNote = res.calcNote;
      patch.policyVersionId = version.id;
      if (cat.unit !== "amount") patch.amountRequested = res.amountMyr;
      used.push({ categoryId: cat.id, date: line.expenseDate, amount: res.amountClaimable });
    } catch (e) {
      if (!(e instanceof CalcError)) throw e;
      patch.amountMyr = 0;
      patch.amountClaimable = 0;
      patch.calcNote = e.message;
      errors.push({ lineId: line.id, message: e.message });
    }
    patch.glAccountId = cat ? pickGl(cat, sub, line.chargeable) : null;
    await db.update(claimLines).set(patch).where(eq(claimLines.id, line.id));
    totalRequested += patch.amountMyr ?? 0;
    totalClaimable += patch.amountClaimable ?? 0;
  }

  await db
    .update(claims)
    .set({ totalRequested: round2(totalRequested), totalClaimable: round2(totalClaimable), updatedAt: new Date() })
    .where(eq(claims.id, claimId));
  return { errors };
}

export type NewLine = {
  claimId: number;
  expenseDate: string;
  categoryId: number;
  subtypeId?: number | null;
  description?: string | null;
  quantity?: number | null;
  amountRequested?: number | null;
  currency?: string;
  fxRate?: number;
  chargeable: boolean;
  clientSiteId?: number | null;
  siteVisitPlanId?: number | null;
};

/** Insert a line and calculate it. If it cannot be calculated the line is removed and the reason returned. */
export async function addClaimLine(db: DB, input: NewLine): Promise<{ ok: true; lineId: number } | { ok: false; error: string }> {
  const [owner] = await db.select().from(claims).where(eq(claims.id, input.claimId));
  if (!owner) return { ok: false, error: "Claim not found." };
  const dateProblem = expenseDateProblem(input.expenseDate, today(), owner.jobCodeId === null);
  if (dateProblem) return { ok: false, error: dateProblem };
  const [row] = await db
    .insert(claimLines)
    .values({
      claimId: input.claimId,
      expenseDate: input.expenseDate,
      categoryId: input.categoryId,
      subtypeId: input.subtypeId ?? null,
      description: input.description ?? null,
      quantity: input.quantity ?? null,
      currency: input.currency ?? "MYR",
      fxRate: input.fxRate ?? 1,
      amountRequested: input.amountRequested ?? 0,
      chargeable: input.chargeable,
      clientSiteId: input.clientSiteId ?? null,
      siteVisitPlanId: input.siteVisitPlanId ?? null,
    })
    .returning();
  const { errors } = await recalcClaim(db, input.claimId);
  const err = errors.find((e) => e.lineId === row.id);
  if (err) {
    await db.delete(claimLines).where(eq(claimLines.id, row.id));
    await recalcClaim(db, input.claimId);
    return { ok: false, error: err.message };
  }
  return { ok: true, lineId: row.id };
}
