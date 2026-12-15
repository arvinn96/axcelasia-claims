"use server";
/**
 * Upload straight onto a claim: each file is saved, read by AI and turned into expense lines by itself.
 * Called one file at a time from the claim page so any number of files can be added with visible progress.
 * Documents the AI cannot add by itself stay on the claim under "Needs your details".
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, isNotNull } from "drizzle-orm";
import { getDb } from "@/db";
import { attachments, claims } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { saveUpload, UploadError } from "@/lib/storage";
import { parseId } from "@/lib/claims/validate";
import { canEditClaim } from "@/lib/claims/access";
import { runChecks } from "@/lib/claims/checks";
import { tollEntries } from "@/lib/claims/inbox";
import { storedReading } from "@/lib/claims/receipt-reading";
import { buildContext, readAttachment } from "@/lib/claims/receipts-google";
import { readingProvider } from "@/lib/claims/reading-provider";
import { addOneDocument, addTollStatement, autoFieldsFor } from "@/lib/claims/add-document";

async function editableClaim(rawId: unknown) {
  const user = await requireUser();
  const db = await getDb();
  const id = parseId(rawId);
  const [claim] = id ? await db.select().from(claims).where(eq(claims.id, id)) : [];
  if (!claim || !(await canEditClaim(db, user, claim))) return { user, db, claim: null };
  return { user, db, claim };
}

export type ClaimUploadResult = { ok: boolean; id?: number; name?: string; error?: string; aiReady: boolean };

/** Save one file onto the claim (not yet a line). */
export async function uploadClaimFile(formData: FormData): Promise<ClaimUploadResult> {
  const { user, db, claim } = await editableClaim(formData.get("claimId"));
  const aiReady = !!(await readingProvider(db));
  if (!claim) return { ok: false, error: "This claim can no longer be changed.", aiReady };
  const f = formData.get("file");
  if (!f || typeof f === "string" || f.size === 0) return { ok: false, error: "Empty file.", aiReady };
  try {
    const st = await saveUpload(f, "inbox");
    const [row] = await db
      .insert(attachments)
      .values({ uploaderId: user.id, claimId: claim.id, fileName: st.fileName, filePath: st.filePath, mime: st.mime, size: st.size, sha256: st.sha256, status: "unsorted" })
      .returning();
    return { ok: true, id: row.id, name: row.fileName, aiReady };
  } catch (e) {
    if (e instanceof UploadError) return { ok: false, error: e.message, aiReady };
    throw e;
  }
}

export type ProcessResult = { id: number; state: "added" | "needs_details"; summary?: string; reason?: string };

/** Read one uploaded file with AI and add it to the claim as line(s), or say what the person must fill in. */
export async function processClaimFile(attachmentId: number): Promise<ProcessResult> {
  const user = await requireUser();
  const db = await getDb();
  const id = parseId(attachmentId) ?? 0;
  const [att] = await db
    .select()
    .from(attachments)
    .where(and(eq(attachments.id, id), eq(attachments.uploaderId, user.id), eq(attachments.status, "unsorted"), isNotNull(attachments.claimId)));
  if (!att) return { id, state: "needs_details", reason: "Document not found." };
  const { claim } = await editableClaim(att.claimId);
  if (!claim) return { id, state: "needs_details", reason: "This claim can no longer be changed." };

  if (!(await readingProvider(db))) return { id, state: "needs_details", reason: "AI reading is not set up, so fill in the details yourself." };
  if (!att.extracted) await readAttachment(db, att, await buildContext(db, user.id));
  const [read] = await db.select().from(attachments).where(eq(attachments.id, att.id));
  const { facts, error } = storedReading(read?.extracted);
  if (error) return { id, state: "needs_details", reason: `Couldn't read it: ${error}` };
  if (!facts) return { id, state: "needs_details", reason: "This file type can't be read. Fill in the details yourself." };

  // Toll / e-wallet statements become one line per charge.
  if (tollEntries(facts.entries).length) {
    const r = await addTollStatement(db, user, read!, claim.id);
    if (!r.ok) return { id, state: "needs_details", reason: r.reason };
    const bits = [r.added ? `${r.added} toll/parking line${r.added === 1 ? "" : "s"} added` : null, r.matched ? `${r.matched} planned toll line${r.matched === 1 ? "" : "s"} confirmed` : null, r.skipped ? `${r.skipped} already claimed` : null, r.refused ? `${r.refused} outside the period` : null].filter(Boolean);
    return { id, state: "added", summary: `Statement · ${bits.join(", ")}` };
  }

  const auto = await autoFieldsFor(db, facts, claim);
  if (!auto.ok) return { id, state: "needs_details", reason: auto.reason };
  const fields: Record<string, string> = { ...auto.fields, target: `claim:${claim.id}` };
  const res = await addOneDocument(db, user, (k) => fields[k] ?? "", att.id);
  if (!res.ok) return { id, state: "needs_details", reason: res.error };
  return { id, state: "added", summary: auto.summary };
}

/** After a batch: run the claim checks once and refresh the page. */
export async function finishClaimUpload(claimId: number): Promise<void> {
  const { db, claim } = await editableClaim(claimId);
  if (!claim) return;
  await runChecks(db, claim.id);
  revalidatePath(`/claims/${claim.id}`);
  revalidatePath("/claims");
}

function back(claimId: number, kind: "error" | "notice", msg: string): never {
  redirect(`/claims/${claimId}?${kind}=${encodeURIComponent(msg)}#needs-details`);
}

/** "Needs your details" card: add the document with the details the person filled in. */
export async function addClaimDocument(formData: FormData) {
  const { user, db, claim } = await editableClaim(formData.get("claimId"));
  if (!claim) redirect("/claims?error=" + encodeURIComponent("This claim can no longer be changed."));
  const get = (k: string) => {
    const v = formData.get(k);
    return typeof v === "string" ? v.trim() : "";
  };
  const fields: Record<string, string> = { category: get("category"), date: get("date"), amount: get("amount"), currency: get("currency") || "MYR", fxRate: get("fxRate"), description: get("description"), target: `claim:${claim.id}` };
  const res = await addOneDocument(db, user, (k) => fields[k] ?? "", formData.get("attachmentId"));
  if (!res.ok) back(claim.id, "error", res.error);
  await runChecks(db, claim.id);
  revalidatePath(`/claims/${claim.id}`);
  redirect(`/claims/${claim.id}?notice=${encodeURIComponent("Expense added.")}`);
}

/** "Needs your details" card: take the document off this claim and put it in the upload inbox instead. */
export async function moveClaimDocumentToInbox(formData: FormData) {
  const { user, db, claim } = await editableClaim(formData.get("claimId"));
  if (!claim) redirect("/claims");
  const id = parseId(formData.get("attachmentId"));
  if (id) {
    await db
      .update(attachments)
      .set({ claimId: null })
      .where(and(eq(attachments.id, id), eq(attachments.uploaderId, user.id), eq(attachments.claimId, claim.id), eq(attachments.status, "unsorted")));
  }
  revalidatePath(`/claims/${claim.id}`);
  revalidatePath("/claims/inbox");
  redirect(`/claims/${claim.id}?notice=${encodeURIComponent("Moved to your upload inbox.")}`);
}

/** "Needs your details" card: try reading again (e.g. after the Gemini key was added). */
export async function rereadClaimDocument(formData: FormData) {
  const { db, claim } = await editableClaim(formData.get("claimId"));
  if (!claim) redirect("/claims");
  const id = parseId(formData.get("attachmentId"));
  if (id) await db.update(attachments).set({ extracted: null }).where(and(eq(attachments.id, id), eq(attachments.claimId, claim.id), eq(attachments.status, "unsorted")));
  const r = id ? await processClaimFile(id) : null;
  if (r?.state === "added") await runChecks(db, claim.id);
  revalidatePath(`/claims/${claim.id}`);
  if (r?.state === "added") redirect(`/claims/${claim.id}?notice=${encodeURIComponent(`Read and added: ${r.summary}`)}`);
  back(claim.id, "error", r?.reason ?? "Could not read it.");
}

/** Bulk "Add selected" on the Needs-your-details list: one document per call, with the details from its card. */
export async function addClaimDocumentFields(claimId: number, attachmentId: number, fields: Record<string, string>): Promise<{ id: number; ok: boolean; error?: string }> {
  const { user, db, claim } = await editableClaim(claimId);
  if (!claim) return { id: attachmentId, ok: false, error: "This claim can no longer be changed." };
  const f: Record<string, string> = {
    category: String(fields.category ?? "").trim(),
    date: String(fields.date ?? "").trim(),
    amount: String(fields.amount ?? "").trim(),
    currency: String(fields.currency ?? "").trim() || "MYR",
    fxRate: String(fields.fxRate ?? "").trim(),
    description: String(fields.description ?? "").trim(),
    target: `claim:${claim.id}`,
  };
  const res = await addOneDocument(db, user, (k) => f[k] ?? "", attachmentId);
  return res.ok ? { id: attachmentId, ok: true } : { id: attachmentId, ok: false, error: res.error };
}

/** Bulk "Read selected again": clear the earlier reading and try again. */
export async function rereadClaimDocumentById(claimId: number, attachmentId: number): Promise<ProcessResult> {
  const { db, claim } = await editableClaim(claimId);
  if (!claim) return { id: attachmentId, state: "needs_details", reason: "This claim can no longer be changed." };
  const id = parseId(attachmentId);
  if (!id) return { id: attachmentId, state: "needs_details", reason: "Document not found." };
  await db.update(attachments).set({ extracted: null }).where(and(eq(attachments.id, id), eq(attachments.claimId, claim.id), eq(attachments.status, "unsorted")));
  return processClaimFile(id);
}
