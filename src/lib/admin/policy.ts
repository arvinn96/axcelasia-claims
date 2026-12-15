import { and, desc, eq, lt } from "drizzle-orm";
import type { DB } from "@/db";
import { policyRules, policyVersions } from "@/db/schema";

/** Categories that had rules in the previous published version but have none in this one. */
export async function lostCategories(db: DB, vid: number, versionNo: number) {
  const [prev] = await db
    .select()
    .from(policyVersions)
    .where(and(eq(policyVersions.status, "published"), lt(policyVersions.versionNo, versionNo)))
    .orderBy(desc(policyVersions.versionNo))
    .limit(1);
  if (!prev) return null;
  const before = await db.select({ c: policyRules.categoryId }).from(policyRules).where(eq(policyRules.policyVersionId, prev.id));
  const now = await db.select({ c: policyRules.categoryId }).from(policyRules).where(eq(policyRules.policyVersionId, vid));
  const nowSet = new Set(now.map((r) => r.c));
  const lost = [...new Set(before.map((r) => r.c))].filter((c) => !nowSet.has(c));
  return { prev, prevCount: before.length, nowCount: now.length, fewer: now.length < before.length, lost };
}

