"use server";
import { and, desc, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { categorySubtypes, expenseCategories, policyRules, policyVersions } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { UploadError, readStored, saveUpload } from "@/lib/storage";
import { GeminiError } from "@/lib/google/gemini-parse";
import { geminiReady } from "@/lib/google/gemini";
import { liveGeminiCall } from "@/lib/admin/policy-ai";
import { runProposal } from "@/lib/admin/policy-ai-run";
import { lostCategories } from "@/lib/admin/policy";
import { done, fail, optId, optNum, optStr, parseForm, reqDate, reqInt, reqStr } from "@/lib/admin/common";

const LIST = "/admin/policy";

export async function createVersion(fd: FormData) {
  const admin = await requireAdmin();
  const back = `${LIST}/new`;
  const v = parseForm(z.object({ title: reqStr("Title"), effectiveFrom: reqDate("Effective-from date"), copyFromId: optId, notes: optStr }), fd, back);
  const db = await getDb();
  let src: typeof policyVersions.$inferSelect | undefined;
  if (v.copyFromId) {
    [src] = await db.select().from(policyVersions).where(eq(policyVersions.id, v.copyFromId));
    if (!src) fail(back, "The version to copy from was not found.");
  }
  const file = fd.get("file");
  let stored: Awaited<ReturnType<typeof saveUpload>> | null = null;
  if (file instanceof File && file.size > 0) {
    try {
      stored = await saveUpload(file, "policy", { allowWord: true });
    } catch (e) {
      if (e instanceof UploadError) fail(back, e.message);
      throw e;
    }
  }
  const [last] = await db.select({ n: policyVersions.versionNo }).from(policyVersions).orderBy(desc(policyVersions.versionNo)).limit(1);
  const [row] = await db
    .insert(policyVersions)
    .values({
      versionNo: (last?.n ?? 0) + 1,
      title: v.title,
      effectiveFrom: v.effectiveFrom,
      status: "draft",
      notes: v.notes,
      filePath: stored?.filePath ?? null,
      fileName: stored?.fileName ?? null,
    })
    .returning();
  let copied = 0;
  if (src) {
    const rules = await db.select().from(policyRules).where(eq(policyRules.policyVersionId, src.id));
    if (rules.length) {
      await db.insert(policyRules).values(
        rules.map((r) => ({
          policyVersionId: row.id, categoryId: r.categoryId, subtypeId: r.subtypeId, grade: r.grade,
          ruleType: r.ruleType, amount: r.amount, clauseRef: r.clauseRef, notes: r.notes, proposed: r.proposed, sourceText: r.sourceText,
        })),
      );
      copied = rules.length;
    }
  }
  await audit(db, admin.id, "policy_version", row.id, "create", undefined, { ...row, copiedFromVersionNo: src?.versionNo ?? null, rulesCopied: copied });
  revalidatePath(LIST);
  done(`${LIST}/${row.id}`, `Version ${row.versionNo} created as a draft${copied ? ` with ${copied} rules copied` : ""}.`);
}

const ruleSchema = z.object({
  policyVersionId: reqInt("Version"),
  ruleId: optId,
  categoryId: reqInt("Category"),
  subtypeId: optId,
  grade: optStr,
  ruleType: z.enum(["rate_per_unit", "cap_per_transaction", "cap_per_day", "cap_per_month", "cap_per_year", "receipt_threshold", "not_claimable"], { error: "Choose a rule type" }),
  amount: optNum,
  clauseRef: optStr,
  notes: optStr,
});

async function draftVersion(vid: number, back: string) {
  const db = await getDb();
  const [ver] = await db.select().from(policyVersions).where(eq(policyVersions.id, vid));
  if (!ver) fail(LIST, "Policy version not found.");
  if (ver.status !== "draft") fail(back, "Published versions cannot be changed. Create a new version instead.");
  return { db, ver };
}

export async function saveRule(fd: FormData) {
  const admin = await requireAdmin();
  const vid = Number(fd.get("policyVersionId"));
  const back = `${LIST}/${vid}`;
  const v = parseForm(ruleSchema, fd, back);
  const { db } = await draftVersion(vid, back);
  const [cat] = await db.select().from(expenseCategories).where(eq(expenseCategories.id, v.categoryId));
  if (!cat) fail(back, "Category not found.");
  if (v.subtypeId) {
    const [st] = await db.select().from(categorySubtypes).where(and(eq(categorySubtypes.id, v.subtypeId), eq(categorySubtypes.categoryId, v.categoryId)));
    if (!st) fail(back, "That sub-type does not belong to the chosen category.");
  }
  if (v.ruleType !== "not_claimable" && (v.amount == null || v.amount < 0)) fail(back, "Enter an amount (zero or more) for this rule type.");
  const values = {
    categoryId: v.categoryId, subtypeId: v.subtypeId, grade: v.grade, ruleType: v.ruleType,
    amount: v.ruleType === "not_claimable" ? null : v.amount, clauseRef: v.clauseRef, notes: v.notes,
  };
  if (!v.ruleId) {
    const [row] = await db.insert(policyRules).values({ ...values, policyVersionId: vid }).returning();
    await audit(db, admin.id, "policy_rule", row.id, "create", undefined, row);
    revalidatePath(back);
    done(back, "Rule added.");
  }
  const [before] = await db.select().from(policyRules).where(and(eq(policyRules.id, v.ruleId), eq(policyRules.policyVersionId, vid)));
  if (!before) fail(back, "Rule not found.");
  // Saving an edited proposed rule means the admin has reviewed it: it is no longer a proposal.
  const [after] = await db.update(policyRules).set({ ...values, proposed: false }).where(eq(policyRules.id, v.ruleId)).returning();
  await audit(db, admin.id, "policy_rule", v.ruleId, "update", before, after);
  revalidatePath(back);
  done(back, "Rule saved.");
}

export async function deleteRule(fd: FormData) {
  const admin = await requireAdmin();
  const vid = Number(fd.get("policyVersionId"));
  const back = `${LIST}/${vid}`;
  const v = parseForm(z.object({ ruleId: reqInt("Rule") }), fd, back);
  const { db } = await draftVersion(vid, back);
  const [before] = await db.select().from(policyRules).where(and(eq(policyRules.id, v.ruleId), eq(policyRules.policyVersionId, vid)));
  if (!before) fail(back, "Rule not found.");
  await db.delete(policyRules).where(eq(policyRules.id, v.ruleId));
  await audit(db, admin.id, "policy_rule", v.ruleId, "delete", before, undefined);
  revalidatePath(back);
  done(back, "Rule deleted.");
}

export async function publishVersion(fd: FormData) {
  const admin = await requireAdmin();
  const vid = Number(fd.get("policyVersionId"));
  const back = `${LIST}/${vid}`;
  const { db, ver } = await draftVersion(vid, back);
  const rules = await db.select({ id: policyRules.id }).from(policyRules).where(eq(policyRules.policyVersionId, vid)).limit(1);
  if (!rules.length) fail(back, "Add at least one rule before publishing.");
  const [pending] = await db.select({ n: sql<number>`count(*)::int` }).from(policyRules).where(and(eq(policyRules.policyVersionId, vid), eq(policyRules.proposed, true)));
  if (pending.n > 0) fail(back, `${pending.n} suggested ${pending.n === 1 ? "rule is" : "rules are"} still waiting for your review. Accept, edit or discard ${pending.n === 1 ? "it" : "each one"} before publishing.`);
  const cmp = await lostCategories(db, vid, ver.versionNo);
  if (cmp?.fewer && fd.get("confirmFewer") !== "on") fail(back, "This version has fewer rules than the previous published version. Tick the confirmation box if that is intended.");
  const [after] = await db
    .update(policyVersions)
    .set({ status: "published", publishedById: admin.id, publishedAt: new Date() })
    .where(and(eq(policyVersions.id, vid), eq(policyVersions.status, "draft")))
    .returning();
  if (!after) fail(back, "This was changed by someone else; refresh and try again.");
  await audit(db, admin.id, "policy_version", vid, "publish", ver, after);
  revalidatePath(LIST);
  revalidatePath(back);
  done(back, "Version published. It is now read-only.");
}

export async function proposeRulesAction(fd: FormData) {
  const admin = await requireAdmin();
  const vid = Number(fd.get("policyVersionId"));
  const back = `${LIST}/${vid}`;
  const { db, ver } = await draftVersion(vid, back);
  if (!ver.filePath) fail(back, "Upload a policy document first. This version has none.");
  if (!(await geminiReady(db))) fail(back, "Add the Gemini key on Admin → Integrations to use this.");
  let res: Awaited<ReturnType<typeof runProposal>>;
  try {
    res = await runProposal(db, vid, await readStored(ver.filePath), ver.filePath, liveGeminiCall(db));
  } catch (e) {
    if (e instanceof GeminiError) fail(back, e.message);
    fail(back, "The policy document could not be read. Check the file is still there and try again.");
  }
  await audit(db, admin.id, "policy_version", vid, "propose_rules", undefined, res);
  revalidatePath(back);
  if (res.added === 0) fail(back, `Gemini found no rules it could use in this document${res.skipped ? ` (${res.skipped} suggestions were rejected as invalid)` : ""}. You can type the rules in instead.`);
  done(back, `${res.added} suggested rules added for your review${res.skipped ? `; ${res.skipped} invalid suggestions were left out` : ""}. Check each one against the policy wording, then accept, edit or discard it.`);
}

export async function acceptRule(fd: FormData) {
  const admin = await requireAdmin();
  const vid = Number(fd.get("policyVersionId"));
  const back = `${LIST}/${vid}`;
  const v = parseForm(z.object({ ruleId: reqInt("Rule") }), fd, back);
  const { db } = await draftVersion(vid, back);
  const [before] = await db.select().from(policyRules).where(and(eq(policyRules.id, v.ruleId), eq(policyRules.policyVersionId, vid)));
  if (!before) fail(back, "Rule not found.");
  const [after] = await db.update(policyRules).set({ proposed: false }).where(eq(policyRules.id, v.ruleId)).returning();
  await audit(db, admin.id, "policy_rule", v.ruleId, "accept_proposed", before, after);
  revalidatePath(back);
  done(back, "Rule accepted.");
}

export async function acceptAllRules(fd: FormData) {
  const admin = await requireAdmin();
  const vid = Number(fd.get("policyVersionId"));
  const back = `${LIST}/${vid}`;
  const { db } = await draftVersion(vid, back);
  const rows = await db.update(policyRules).set({ proposed: false }).where(and(eq(policyRules.policyVersionId, vid), eq(policyRules.proposed, true))).returning({ id: policyRules.id });
  await audit(db, admin.id, "policy_version", vid, "accept_all_proposed", undefined, { count: rows.length });
  revalidatePath(back);
  done(back, `${rows.length} suggested rules accepted.`);
}

export async function discardRule(fd: FormData) {
  const admin = await requireAdmin();
  const vid = Number(fd.get("policyVersionId"));
  const back = `${LIST}/${vid}`;
  const v = parseForm(z.object({ ruleId: reqInt("Rule") }), fd, back);
  const { db } = await draftVersion(vid, back);
  const [before] = await db.select().from(policyRules).where(and(eq(policyRules.id, v.ruleId), eq(policyRules.policyVersionId, vid), eq(policyRules.proposed, true)));
  if (!before) fail(back, "Suggested rule not found.");
  await db.delete(policyRules).where(eq(policyRules.id, v.ruleId));
  await audit(db, admin.id, "policy_rule", v.ruleId, "discard_proposed", before, undefined);
  revalidatePath(back);
  done(back, "Suggested rule discarded.");
}
