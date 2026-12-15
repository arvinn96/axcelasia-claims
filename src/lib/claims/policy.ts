import { and, desc, eq, lte } from "drizzle-orm";
import type { DB } from "@/db";
import { policyRules, policyVersions, type PolicyRule } from "@/db/schema";

/** Latest published policy version whose effective date is on or before the expense date. */
export async function activePolicyVersion(db: DB, expenseDate: string) {
  const [v] = await db
    .select()
    .from(policyVersions)
    .where(and(eq(policyVersions.status, "published"), lte(policyVersions.effectiveFrom, expenseDate)))
    .orderBy(desc(policyVersions.effectiveFrom), desc(policyVersions.versionNo))
    .limit(1);
  return v ?? null;
}

/**
 * The rules that apply to a category / sub-type / grade, one per rule type.
 * A sub-type specific rule beats a category-wide rule; a grade specific rule beats an all-grades rule.
 */
export async function rulesFor(
  db: DB,
  versionId: number,
  categoryId: number,
  subtypeId: number | null | undefined,
  grade: string | null | undefined,
): Promise<PolicyRule[]> {
  const all = await db
    .select()
    .from(policyRules)
    .where(and(eq(policyRules.policyVersionId, versionId), eq(policyRules.categoryId, categoryId)));
  const best = new Map<string, { rule: PolicyRule; score: number }>();
  for (const r of all) {
    if (r.subtypeId !== null && r.subtypeId !== (subtypeId ?? null)) continue;
    if (r.grade !== null && r.grade !== (grade ?? null)) continue;
    const score = (r.subtypeId !== null ? 2 : 0) + (r.grade !== null ? 1 : 0);
    const cur = best.get(r.ruleType);
    if (!cur || score > cur.score || (score === cur.score && r.id > cur.rule.id)) best.set(r.ruleType, { rule: r, score });
  }
  return [...best.values()].map((b) => b.rule);
}
