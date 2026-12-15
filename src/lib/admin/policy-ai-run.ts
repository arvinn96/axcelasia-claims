import { and, eq } from "drizzle-orm";
import type { DB } from "@/db";
import { categorySubtypes, expenseCategories, policyRules, users } from "@/db/schema";
import { proposeRules, type GeminiCall } from "./policy-ai";

/**
 * Ask Gemini for rules from the document and save them as draft rules with proposed = true.
 * Earlier proposals that nobody has reviewed yet are replaced; rules the admin typed or accepted are never touched.
 */
export async function runProposal(db: DB, versionId: number, file: Buffer, fileName: string, call: GeminiCall) {
  const cats = await db.select().from(expenseCategories).where(eq(expenseCategories.active, true)).orderBy(expenseCategories.sortOrder);
  const subs = await db.select().from(categorySubtypes).where(eq(categorySubtypes.active, true)).orderBy(categorySubtypes.sortOrder);
  const grades = [...new Set((await db.select({ g: users.grade }).from(users)).map((r) => r.g).filter((g): g is string => !!g))].sort();
  const ctx = {
    grades,
    categories: cats.map((c) => ({ id: c.id, code: c.code, name: c.name, unit: c.unit, subtypes: subs.filter((s) => s.categoryId === c.id).map((s) => ({ id: s.id, name: s.name })) })),
  };
  const { rules, skipped } = await proposeRules(file, fileName, ctx, call);
  const replaced = await db.delete(policyRules).where(and(eq(policyRules.policyVersionId, versionId), eq(policyRules.proposed, true))).returning({ id: policyRules.id });
  if (rules.length) {
    await db.insert(policyRules).values(
      rules.map((r) => ({
        policyVersionId: versionId, categoryId: r.categoryId, subtypeId: r.subtypeId, grade: r.grade, ruleType: r.ruleType,
        amount: r.amount, clauseRef: r.clauseRef, notes: null, proposed: true, sourceText: r.sourceText,
      })),
    );
  }
  return { added: rules.length, skipped, replaced: replaced.length };
}
