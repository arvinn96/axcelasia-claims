import { and, eq, inArray, isNotNull, or } from "drizzle-orm";
import type { DB } from "@/db";
import { claimLines, claims, expenseCategories, policyRules, users } from "@/db/schema";
import { round2 } from "@/lib/money";
import { activePolicyVersion, rulesFor } from "./policy";

export type BenefitBalance = {
  categoryId: number;
  name: string;
  period: "year" | "month";
  periodLabel: string;
  limit: number;
  pending: number;
  approved: number;
  remaining: number;
  clauseRef: string | null;
};

/** For each benefit category with a yearly or monthly cap: the limit, what is pending/approved this period, and what is left. */
export async function benefitBalances(db: DB, userId: number, on: string): Promise<BenefitBalance[]> {
  const version = await activePolicyVersion(db, on);
  if (!version) return [];
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  const cats = await db.select().from(expenseCategories).where(and(eq(expenseCategories.kind, "benefit"), eq(expenseCategories.active, true)));
  const capped = await db
    .select({ categoryId: policyRules.categoryId })
    .from(policyRules)
    .where(and(eq(policyRules.policyVersionId, version.id), inArray(policyRules.ruleType, ["cap_per_year", "cap_per_month"]), isNotNull(policyRules.amount)));
  const capCats = new Set(capped.map((c) => c.categoryId));

  const mine = await db
    .select({
      categoryId: claimLines.categoryId,
      date: claimLines.expenseDate,
      claimable: claimLines.amountClaimable,
      approved: claimLines.amountApproved,
      lineStatus: claimLines.lineStatus,
      status: claims.status,
    })
    .from(claimLines)
    .innerJoin(claims, eq(claims.id, claimLines.claimId))
    .where(and(eq(claims.claimantId, userId), or(eq(claims.status, "submitted"), eq(claims.status, "with_approver"), eq(claims.status, "approved"), eq(claims.status, "processed"))));

  const out: BenefitBalance[] = [];
  for (const c of cats) {
    if (!capCats.has(c.id)) continue;
    const rules = await rulesFor(db, version.id, c.id, null, user?.grade);
    const month = rules.find((r) => r.ruleType === "cap_per_month" && r.amount !== null);
    const year = rules.find((r) => r.ruleType === "cap_per_year" && r.amount !== null);
    const rule = month ?? year;
    if (!rule) continue;
    const period = month ? "month" : "year";
    const key = period === "month" ? on.slice(0, 7) : on.slice(0, 4);
    let pending = 0;
    let approved = 0;
    for (const l of mine) {
      if (l.categoryId !== c.id || l.lineStatus === "rejected") continue;
      if (l.date.slice(0, key.length) !== key) continue;
      if (l.status === "approved" || l.status === "processed") approved += l.approved ?? l.claimable;
      else pending += l.claimable;
    }
    const limit = Number(rule.amount);
    out.push({
      categoryId: c.id,
      name: c.name,
      period,
      periodLabel: period === "month" ? "this month" : "this year",
      limit,
      pending: round2(pending),
      approved: round2(approved),
      remaining: round2(Math.max(0, limit - pending - approved)),
      clauseRef: rule.clauseRef,
    });
  }
  return out;
}
