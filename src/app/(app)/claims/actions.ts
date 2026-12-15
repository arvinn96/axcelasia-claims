"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import type { DB } from "@/db";
import { attachments, categorySubtypes, checks, claimLines, claims, clientSites, expenseCategories, jobCodes, type Claim, type ClaimLine } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { jobPhase, membershipRole } from "@/lib/jobcodes";
import { nextClaimNo } from "@/lib/numbering";
import { saveUpload, UploadError } from "@/lib/storage";
import { today } from "@/lib/dates";
import { canEditClaim, principalsFor } from "@/lib/claims/access";
import { addClaimLine, recalcClaim, type NewLine } from "@/lib/claims/service";
import { lineWindow, runChecks } from "@/lib/claims/checks";
import { submitClaim } from "@/lib/claims/submit";
import { expenseDateProblem, isRealDate, LIMITS, parseId } from "@/lib/claims/validate";

function go(path: string, kind: "error" | "notice", messages: string | string[]): never {
  const url = new URL(path, "http://claims.local");
  for (const m of Array.isArray(messages) ? messages : [messages]) url.searchParams.append(kind, m);
  redirect(`${url.pathname}${url.search}${url.hash}`);
}

const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" ? v.trim() : "";
};
const optNum = (f: FormData, k: string) => {
  const v = str(f, k);
  return v === "" ? null : Number(v);
};
const idField = (f: FormData, k: string) => parseId(str(f, k));

// ------------------------------------------------------------ new claim
export async function createClaim(formData: FormData) {
  const user = await requireUser();
  const db = await getDb();
  const parsed = z
    .object({ kind: z.enum(["project", "benefit"]), jobCodeId: z.coerce.number().int().positive().optional(), title: z.string().max(LIMITS.titleMax).optional(), onBehalfOf: z.coerce.number().int().positive().optional() })
    .safeParse({
      kind: str(formData, "kind"),
      jobCodeId: str(formData, "jobCodeId") || undefined,
      title: str(formData, "title") || undefined,
      onBehalfOf: str(formData, "onBehalfOf") || undefined,
    });
  if (!parsed.success) go("/claims/new", "error", `Please choose the kind of claim and fill in the form. A title can be up to ${LIMITS.titleMax} characters.`);
  const v = parsed.data;

  let claimantId = user.id;
  let preparedById: number | null = null;
  if (v.onBehalfOf && v.onBehalfOf !== user.id) {
    const ok = (await principalsFor(db, user.id)).some((p) => p.id === v.onBehalfOf);
    if (!ok) go("/claims/new", "error", "You are not allowed to prepare claims for that person.");
    claimantId = v.onBehalfOf;
    preparedById = user.id;
  }

  let jobCodeId: number | null = null;
  if (v.kind === "project") {
    if (!v.jobCodeId) go("/claims/new", "error", "Choose a job code for a project expense claim.");
    const [job] = await db.select().from(jobCodes).where(eq(jobCodes.id, v.jobCodeId));
    if (!job || !(await membershipRole(db, claimantId, job.id))) go("/claims/new", "error", "That job code is not one of the claimant's job codes.");
    const phase = jobPhase(job);
    if (phase !== "active" && phase !== "buffer") go("/claims/new", "error", `Job code ${job.code} is not open for claims (${phase.replace("_", " ")}).`);
    jobCodeId = job.id;
  }

  const title = v.title ?? (v.kind === "benefit" ? "Staff benefit claim" : null);
  const [claim] = await db
    .insert(claims)
    .values({ claimNo: await nextClaimNo(db), claimantId, preparedById, jobCodeId, title, status: "draft" })
    .returning();
  await audit(db, user.id, "claim", claim.id, "create", undefined, { claimNo: claim.claimNo, claimantId, jobCodeId });
  redirect(`/claims/${claim.id}`);
}

// ------------------------------------------------------------ helpers
async function loadEditable(rawClaimId: number | null) {
  const user = await requireUser();
  const db = await getDb();
  if (!rawClaimId) redirect(`/claims?error=${encodeURIComponent("Claim not found.")}`);
  const claimId = rawClaimId;
  const [claim] = await db.select().from(claims).where(eq(claims.id, claimId));
  if (!claim || !(await canEditClaim(db, user, claim))) redirect(`/claims/${claimId}?error=${encodeURIComponent("You cannot change this claim.")}`);
  return { user, db, claim, claimId };
}

/** Saves the files; returns a message for the user when one is refused (wrong type, empty, too large). */
async function saveReceipts(db: Awaited<ReturnType<typeof getDb>>, userId: number, claimId: number, lineId: number, files: File[]): Promise<string | null> {
  for (const f of files) {
    if (!f || typeof f === "string" || f.size === 0) continue;
    try {
      const st = await saveUpload(f, "receipts");
      await db.insert(attachments).values({ claimId, claimLineId: lineId, uploaderId: userId, fileName: st.fileName, filePath: st.filePath, mime: st.mime, size: st.size, sha256: st.sha256, status: "linked" });
    } catch (e) {
      if (e instanceof UploadError) return e.message;
      throw e;
    }
  }
  return null;
}

async function lineInput(db: DB, claim: Claim, formData: FormData, back: string, existing?: ClaimLine): Promise<NewLine> {
  const p = z
    .object({
      expenseDate: z.string().refine(isRealDate),
      categoryId: z.number().int().positive(),
      subtypeId: z.number().int().positive().nullable(),
    })
    .safeParse({ expenseDate: str(formData, "expenseDate"), categoryId: idField(formData, "categoryId"), subtypeId: str(formData, "subtypeId") === "" ? null : idField(formData, "subtypeId") });
  if (!p.success) go(back, "error", "Enter a real date and choose a category.");
  const { expenseDate, categoryId, subtypeId } = p.data;
  const dateProblem = expenseDateProblem(expenseDate, today(), claim.jobCodeId === null);
  if (dateProblem) go(back, "error", dateProblem);
  const description = str(formData, "description");
  if (description.length > LIMITS.descriptionMax) go(back, "error", `The description can be up to ${LIMITS.descriptionMax} characters.`);

  const [cat] = await db.select().from(expenseCategories).where(eq(expenseCategories.id, categoryId));
  if (!cat || (!cat.active && cat.id !== existing?.categoryId)) go(back, "error", "That category is not available.");
  if ((cat.kind === "benefit") !== (claim.jobCodeId === null)) go(back, "error", claim.jobCodeId ? "Staff benefits cannot be claimed on a project claim." : "Project expenses cannot be claimed on a staff benefit claim.");

  const subs = (await db.select().from(categorySubtypes).where(eq(categorySubtypes.categoryId, cat.id)))
    .filter((s) => s.active || s.id === existing?.subtypeId);
  let sub = null;
  if (subs.length) {
    sub = subs.find((s) => s.id === subtypeId);
    if (!sub) go(back, "error", `Choose a type for ${cat.name}.`);
  }

  let chargeable = false;
  if (claim.jobCodeId) {
    const [job] = await db.select().from(jobCodes).where(eq(jobCodes.id, claim.jobCodeId));
    const w = lineWindow(job, claim, expenseDate);
    if (!w.ok) go(back, "error", w.reason);
    chargeable = formData.get("chargeable") !== null;
    if (!job.billable || job.billingBasis === "not_billable") chargeable = false;
  }

  let quantity: number | null = null;
  let amountRequested: number | null = null;
  let currency = "MYR";
  let fxRate = 1;
  let clientSiteId = existing && existing.categoryId === categoryId && !cat.isMileage ? existing.clientSiteId : null;
  if (cat.unit === "amount") {
    amountRequested = optNum(formData, "amount");
    if (amountRequested === null || !(amountRequested > 0) || amountRequested > LIMITS.amountMax) go(back, "error", `Enter an amount above zero and up to ${LIMITS.amountMax.toLocaleString("en-US")}.`);
    currency = (str(formData, "currency") || "MYR").toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) go(back, "error", "Currency must be a 3-letter code such as MYR or USD.");
    fxRate = currency === "MYR" ? 1 : (optNum(formData, "fxRate") ?? 0);
    if (!(fxRate > 0) || fxRate > LIMITS.fxMax) go(back, "error", `Enter the exchange rate to RM for a foreign currency (above zero, up to ${LIMITS.fxMax.toLocaleString("en-US")}).`);
  } else {
    quantity = optNum(formData, "quantity");
    const qMax = cat.unit === "km" ? LIMITS.kmMax : LIMITS.daysMax;
    if (quantity === null || !(quantity > 0) || quantity > qMax) go(back, "error", cat.unit === "km" ? `Enter the distance in km (above 0, up to ${LIMITS.kmMax.toLocaleString("en-US")}).` : `Enter the number of days (above 0, up to ${LIMITS.daysMax}).`);
    if (cat.isMileage && claim.jobCodeId) {
      const sid = str(formData, "clientSiteId") === "" ? null : idField(formData, "clientSiteId");
      if (sid) {
        const [site] = await db.select().from(clientSites).where(and(eq(clientSites.id, sid), eq(clientSites.jobCodeId, claim.jobCodeId)));
        if (site) clientSiteId = site.id;
      }
    }
  }

  return {
    claimId: claim.id,
    expenseDate,
    categoryId: cat.id,
    subtypeId: sub?.id ?? null,
    description: description || null,
    quantity,
    amountRequested,
    currency,
    fxRate,
    chargeable,
    clientSiteId,
  };
}

// ------------------------------------------------------------ add line
export async function addLine(formData: FormData) {
  const { user, db, claim, claimId } = await loadEditable(idField(formData, "claimId"));
  const back = `/claims/${claimId}`;
  const input = await lineInput(db, claim, formData, back);
  const r = await addClaimLine(db, input);
  if (!r.ok) go(back, "error", r.error);
  const upErr = await saveReceipts(db, user.id, claimId, r.lineId, formData.getAll("receipts") as File[]);
  // A document chosen from the upload inbox ("Fill from a document") is attached to the new line.
  const inboxId = idField(formData, "inboxAttachmentId");
  if (inboxId) {
    await db.update(attachments).set({ claimId, claimLineId: r.lineId, status: "linked" }).where(and(eq(attachments.id, inboxId), eq(attachments.uploaderId, user.id), eq(attachments.status, "unsorted")));
  }
  await runChecks(db, claimId);
  revalidatePath(back);
  revalidatePath("/claims/inbox");
  if (upErr) go(back, "error", `The line was added, but a receipt was not saved: ${upErr}`);
  go(back, "notice", "Line added.");
}

export async function updateLine(formData: FormData) {
  const { user, db, claimId } = await loadEditable(idField(formData, "claimId"));
  const lineId = idField(formData, "lineId");
  const claimPath = `/claims/${claimId}`;
  if (!lineId) go(claimPath, "error", "Expense not found.");
  const editPath = `${claimPath}?editLine=${lineId}#expense-${lineId}`;

  await db.transaction(async (raw) => {
    const tx = raw as unknown as DB;
    const [claim] = await tx.select().from(claims).where(eq(claims.id, claimId)).for("update");
    if (!claim || !(await canEditClaim(tx, user, claim))) go(claimPath, "error", "You cannot change this claim.");
    if (str(formData, "claimUpdatedAt") !== claim.updatedAt.toISOString()) {
      go(editPath, "error", "This claim changed while you were editing it. Check the latest details and try again.");
    }
    const lineFilter = and(eq(claimLines.id, lineId), eq(claimLines.claimId, claimId));
    const [before] = await tx.select().from(claimLines).where(lineFilter).for("update");
    if (!before) go(claimPath, "error", "Expense not found.");

    const input = await lineInput(tx, claim, formData, editPath, before);
    await tx.update(claimLines).set({
      expenseDate: input.expenseDate,
      categoryId: input.categoryId,
      subtypeId: input.subtypeId,
      description: input.description,
      quantity: input.quantity,
      amountRequested: input.amountRequested ?? 0,
      currency: input.currency,
      fxRate: input.fxRate,
      chargeable: input.chargeable,
      clientSiteId: input.clientSiteId,
      amountApproved: null,
      approverRemark: null,
      lineStatus: "pending",
    }).where(lineFilter);

    const { errors } = await recalcClaim(tx, claimId);
    const problem = errors.find((error) => error.lineId === lineId);
    if (problem) go(editPath, "error", problem.message);
    await tx.delete(checks).where(and(eq(checks.claimId, claimId), eq(checks.source, "ai")));
    await runChecks(tx, claimId, { readReceipts: false });
    const [after] = await tx.select().from(claimLines).where(lineFilter);
    await audit(tx, user.id, "claim_line", lineId, "update", before, after);
  });
  revalidatePath(claimPath);
  revalidatePath("/claims");
  revalidatePath("/");
  go(`${claimPath}#expense-${lineId}`, "notice", "Expense updated.");
}

// ------------------------------------------------------------ delete line, add receipts
export async function deleteLine(formData: FormData) {
  const { user, db, claimId } = await loadEditable(idField(formData, "claimId"));
  const lineId = idField(formData, "lineId");
  const [line] = lineId ? await db.select().from(claimLines).where(and(eq(claimLines.id, lineId), eq(claimLines.claimId, claimId))) : [];
  if (line && lineId) {
    // receipts go back to the upload inbox rather than being lost
    await db.update(attachments).set({ claimId: null, claimLineId: null, status: "unsorted" }).where(eq(attachments.claimLineId, lineId));
    await db.delete(claimLines).where(eq(claimLines.id, lineId));
    await recalcClaim(db, claimId);
    await runChecks(db, claimId);
    await audit(db, user.id, "claim_line", lineId, "delete", line, undefined);
  }
  revalidatePath(`/claims/${claimId}`);
  go(`/claims/${claimId}`, "notice", "Line deleted. Any receipts on it are back in your upload inbox.");
}

export async function addReceipts(formData: FormData) {
  const { user, db, claimId } = await loadEditable(idField(formData, "claimId"));
  const lineId = idField(formData, "lineId");
  const [line] = lineId ? await db.select().from(claimLines).where(and(eq(claimLines.id, lineId), eq(claimLines.claimId, claimId))) : [];
  if (!line) go(`/claims/${claimId}`, "error", "Line not found.");
  const files = (formData.getAll("receipts") as File[]).filter((f) => f && typeof f !== "string" && f.size > 0);
  if (!files.length) go(`/claims/${claimId}`, "error", "Choose a file to upload.");
  const upErr = await saveReceipts(db, user.id, claimId, line.id, files);
  await runChecks(db, claimId);
  revalidatePath(`/claims/${claimId}`);
  if (upErr) go(`/claims/${claimId}`, "error", upErr);
  go(`/claims/${claimId}`, "notice", "Receipts added.");
}

export async function updateTitle(formData: FormData) {
  const { db, claimId } = await loadEditable(idField(formData, "claimId"));
  if (str(formData, "title").length > LIMITS.titleMax) go(`/claims/${claimId}`, "error", `The title can be up to ${LIMITS.titleMax} characters.`);
  await db.update(claims).set({ title: str(formData, "title") || null, updatedAt: new Date() }).where(eq(claims.id, claimId));
  revalidatePath(`/claims/${claimId}`);
  redirect(`/claims/${claimId}`);
}

// ------------------------------------------------------------ submit
export async function submitClaimAction(formData: FormData) {
  const claimId = idField(formData, "claimId");
  const user = await requireUser();
  const db = await getDb();
  if (!claimId) go("/claims", "error", "Claim not found.");
  const res = await submitClaim(db, user, claimId);
  revalidatePath(`/claims/${claimId}`);
  revalidatePath("/claims");
  if (!res.ok) go(`/claims/${claimId}`, "error", res.errors);
  go(`/claims/${claimId}`, "notice", "Claim submitted. Your approver has been notified.");
}

/** Bulk submit from My claims: one claim per call so the page can show progress. Same rules as the Submit button. */
export async function submitOneClaim(claimId: number): Promise<{ claimId: number; ok: boolean; errors: string[] }> {
  const user = await requireUser();
  const db = await getDb();
  const id = parseId(String(claimId));
  if (!id) return { claimId, ok: false, errors: ["Claim not found."] };
  const res = await submitClaim(db, user, id);
  revalidatePath(`/claims/${id}`);
  revalidatePath("/claims");
  return res.ok ? { claimId: id, ok: true, errors: [] } : { claimId: id, ok: false, errors: res.errors };
}

// ------------------------------------------------------------ re-check
export async function recheckClaim(formData: FormData) {
  const { db, claimId } = await loadEditable(idField(formData, "claimId"));
  await runChecks(db, claimId);
  const { runAiChecks } = await import("@/lib/claims/ai-checks");
  const ai = await runAiChecks(db, claimId);
  revalidatePath(`/claims/${claimId}`);
  go(
    `/claims/${claimId}`,
    "notice",
    ai === "done" ? "Checks refreshed, including the AI policy and job check." : ai === "unavailable" ? "Checks refreshed. The AI check is unavailable right now." : "Checks refreshed.",
  );
}
