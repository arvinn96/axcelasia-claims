"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, inArray, isNotNull, ne } from "drizzle-orm";
import { getDb, type DB } from "@/db";
import { attachments, categorySubtypes, claimLines, claims, expenseCategories, type User } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { saveUpload, UploadError } from "@/lib/storage";
import { fmtDate, today } from "@/lib/dates";
import { isRealDate, LIMITS, parseId } from "@/lib/claims/validate";
import { canEditClaim } from "@/lib/claims/access";
import { addOneDocument } from "@/lib/claims/add-document";
import { lineWindow, runChecks } from "@/lib/claims/checks";
import { addClaimLine, recalcClaim } from "@/lib/claims/service";
import { resolveTarget, isChargeableJob } from "@/lib/claims/drafts";
import { dedupeEntries, matchPlannedTolls, tollEntries } from "@/lib/claims/inbox";
import { storedReading } from "@/lib/claims/receipt-reading";
import { buildContext, readAttachment } from "@/lib/claims/receipts-google";
import { readingProvider } from "@/lib/claims/reading-provider";
import { submitClaim } from "@/lib/claims/submit";

const INBOX = "/claims/inbox";
function go(path: string, kind: "error" | "notice", msg: string): never {
  redirect(`${path}?${kind}=${encodeURIComponent(msg)}`);
}
const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" ? v.trim() : "";
};

export type UploadResult = { ok: boolean; error?: string; docs: Array<{ id: number; name: string }>; aiReady: boolean };

/** Step 1: save the files only (fast). The page then reads them one by one with readInboxDocument, showing progress. */
export async function uploadInboxFiles(formData: FormData): Promise<UploadResult> {
  const user = await requireUser();
  const db = await getDb();
  const docs: UploadResult["docs"] = [];
  let error: string | undefined;
  for (const f of formData.getAll("files") as File[]) {
    if (!f || typeof f === "string" || f.size === 0) continue;
    try {
      const st = await saveUpload(f, "inbox");
      const [row] = await db.insert(attachments).values({ uploaderId: user.id, fileName: st.fileName, filePath: st.filePath, mime: st.mime, size: st.size, sha256: st.sha256, status: "unsorted" }).returning();
      docs.push({ id: row.id, name: row.fileName });
    } catch (e) {
      if (!(e instanceof UploadError)) throw e;
      error = e.message;
      break;
    }
  }
  if (!docs.length && !error) error = "Choose at least one file.";
  revalidatePath(INBOX);
  return { ok: docs.length > 0, error, docs, aiReady: !!(await readingProvider(db)) };
}

const DOC_LABEL: Record<string, string> = {
  receipt: "Receipt", invoice: "Invoice", toll_statement: "Toll statement", ewallet_statement: "E-wallet statement",
  card_statement: "Card statement", hotel_folio: "Hotel bill", boarding_pass: "Boarding pass", not_an_expense: "Not an expense", other: "Document",
};

export type ReadResult = { id: number; state: "read" | "failed" | "not_set_up"; summary?: string; error?: string };

/** Step 2: read one uploaded document with AI and return a one-line summary of what was found. */
export async function readInboxDocument(id: number): Promise<ReadResult> {
  const user = await requireUser();
  const db = await getDb();
  const [att] = await db.select().from(attachments).where(and(eq(attachments.id, Number(id)), eq(attachments.uploaderId, user.id), eq(attachments.status, "unsorted")));
  if (!att) return { id, state: "failed", error: "Document not found." };
  if (!(await readingProvider(db))) return { id, state: "not_set_up" };
  const ok = await readAttachment(db, att, await buildContext(db, user.id));
  revalidatePath(INBOX);
  if (!ok) return { id, state: "failed", error: "This file type can't be read." };
  const [after] = await db.select().from(attachments).where(eq(attachments.id, att.id));
  const { facts, error } = storedReading(after?.extracted);
  if (error || !facts) return { id, state: "failed", error: error ?? "Nothing could be read." };
  const amount = facts.total == null ? null : `${!facts.currency || facts.currency.toUpperCase() === "MYR" ? "RM" : facts.currency} ${facts.total.toFixed(2)}`;
  const entries = facts.entries?.length ? `${facts.entries.length} charges` : null;
  const parts = [DOC_LABEL[facts.documentType ?? ""] ?? "Document", facts.supplier, amount, entries, facts.date ? fmtDate(facts.date) : null].filter(Boolean);
  return { id, state: "read", summary: parts.join(" · ") };
}

async function ownUnsorted(userId: number, raw: unknown) {
  const db = await getDb();
  const id = parseId(raw);
  const [att] = id ? await db.select().from(attachments).where(and(eq(attachments.id, id), eq(attachments.uploaderId, userId), eq(attachments.status, "unsorted"))) : [];
  return { db, att };
}

export async function setAside(formData: FormData) {
  const user = await requireUser();
  const { db, att } = await ownUnsorted(user.id, formData.get("attachmentId"));
  if (att) await db.update(attachments).set({ status: "set_aside" }).where(eq(attachments.id, att.id));
  revalidatePath(INBOX);
  go(INBOX, "notice", "Document set aside.");
}

/** "Read again": clear the stored result and read the document once more. Works from the inbox and from a claim page. */
export async function readAgain(formData: FormData) {
  const user = await requireUser();
  const db = await getDb();
  const id = parseId(formData.get("attachmentId"));
  const [att] = id ? await db.select().from(attachments).where(eq(attachments.id, id)) : [];
  let back = INBOX;
  let allowed = false;
  if (att?.status === "unsorted") allowed = att.uploaderId === user.id;
  else if (att?.claimId) {
    const [claim] = await db.select().from(claims).where(eq(claims.id, att.claimId));
    back = `/claims/${att.claimId}`;
    allowed = !!claim && (await canEditClaim(db, user, claim));
  }
  if (!att || !allowed) go(INBOX, "error", "That document could not be found.");
  const claimant = att.claimId ? (await db.select().from(claims).where(eq(claims.id, att.claimId)))[0]?.claimantId ?? user.id : user.id;
  const ok = await readAttachment(db, att, await buildContext(db, claimant));
  if (att.claimId) await runChecks(db, att.claimId);
  revalidatePath(back);
  if (!ok) go(back, "error", "AI reading is not set up. Ask an administrator to add the Gemini key on Admin → Integrations.");
  const after = (await db.select().from(attachments).where(eq(attachments.id, att.id)))[0];
  const r = storedReading(after?.extracted);
  if (r.error) go(back, "error", `Couldn't read this document: ${r.error}`);
  go(back, "notice", "Document read again.");
}

// ---------------------------------------------------------------- add a document to a claim as a line
export async function addToClaim(formData: FormData) {
  const user = await requireUser();
  const db = await getDb();
  const res = await addOneDocument(db, user, (k) => str(formData, k), formData.get("attachmentId"));
  if (!res.ok) go(INBOX, "error", res.error);
  await runChecks(db, res.claimId);
  revalidatePath(INBOX);
  go(`/claims/${res.claimId}`, "notice", "Document added as a line. Check the details and submit.");
}

export type BulkItem = { attachmentId: number; fields: Record<string, string> };
export type BulkStep = { attachmentId: number; ok: boolean; error?: string; claimId?: number };

/**
 * Bulk add, one document per call so the page can show progress. All documents go to `target`;
 * when that is a new claim, the first document starts it and the page sends the rest to that claim ("claim:<id>").
 */
export async function addInboxDocument(item: BulkItem, target: string): Promise<BulkStep> {
  const user = await requireUser();
  const db = await getDb();
  const fields: Record<string, string> = { ...item.fields, target };
  const res = await addOneDocument(db, user, (k) => String(fields[k] ?? "").trim(), item.attachmentId);
  revalidatePath(INBOX);
  return res.ok ? { attachmentId: item.attachmentId, ok: true, claimId: res.claimId } : { attachmentId: item.attachmentId, ok: false, error: res.error };
}

/** After a bulk add: run the checks once, and submit if asked. */
export async function finishBulkAdd(claimId: number, submit: boolean): Promise<{ submitted: boolean; errors: string[] }> {
  const user = await requireUser();
  const db = await getDb();
  await runChecks(db, claimId);
  revalidatePath(INBOX);
  revalidatePath(`/claims/${claimId}`);
  revalidatePath("/claims");
  if (!submit) return { submitted: false, errors: [] };
  const res = await submitClaim(db, user, claimId);
  return res.ok ? { submitted: true, errors: [] } : { submitted: false, errors: res.errors };
}

// ---------------------------------------------------------------- toll / e-wallet statements
export async function addTollLines(formData: FormData) {
  const user = await requireUser();
  const { db, att } = await ownUnsorted(user.id, formData.get("attachmentId"));
  if (!att) go(INBOX, "error", "That document is no longer in your inbox.");
  const facts = storedReading(att.extracted).facts;
  const entries = tollEntries(facts?.entries);
  if (!entries.length) go(INBOX, "error", "No toll or parking charges were found on this document.");

  const [cat] = await db.select().from(expenseCategories).where(and(eq(expenseCategories.isToll, true), eq(expenseCategories.active, true), eq(expenseCategories.kind, "project")));
  if (!cat) go(INBOX, "error", "There is no parking and toll category set up. Ask an administrator.");
  const target = await resolveTarget(db, user, str(formData, "target"));
  if (!target.ok) go(INBOX, "error", target.error);
  if (target.benefit || !target.job) go(INBOX, "error", "Toll and parking go on a project claim. Choose a project claim or start a new one.");

  const claimantId = target.claim?.claimantId ?? user.id;

  // Planned toll lines (made by a site-visit plan) for the same job and date take this statement as their evidence
  // instead of new duplicate lines being created. The amount is set to the statement's figure and the change is noted.
  const plannedRows = await db
    .select({ id: claimLines.id, date: claimLines.expenseDate, amount: claimLines.amountRequested, description: claimLines.description, claimId: claimLines.claimId })
    .from(claimLines)
    .innerJoin(claims, eq(claims.id, claimLines.claimId))
    .where(and(eq(claims.claimantId, claimantId), eq(claims.jobCodeId, target.job.id), inArray(claims.status, ["draft", "returned"]), eq(claimLines.categoryId, cat.id), isNotNull(claimLines.siteVisitPlanId)));
  const withEvidence = plannedRows.length ? new Set((await db.select({ id: attachments.claimLineId }).from(attachments).where(inArray(attachments.claimLineId, plannedRows.map((p) => p.id)))).map((a) => a.id)) : new Set<number | null>();
  const planned = plannedRows.filter((p) => !withEvidence.has(p.id));
  const { matches, rest } = matchPlannedTolls(entries, planned.map((p) => ({ lineId: p.id, date: p.date, amount: p.amount })));
  const matchedClaimIds = new Set<number>();
  for (const m of matches) {
    const row = planned.find((p) => p.id === m.lineId)!;
    matchedClaimIds.add(row.claimId);
    const changed = Math.abs(m.amount - m.plannedAmount) > 0.004;
    const note = changed ? ` (planned RM ${m.plannedAmount.toFixed(2)}, changed to RM ${m.amount.toFixed(2)} from the statement)` : " (confirmed by statement)";
    await db.update(claimLines).set({ amountRequested: m.amount, description: `${row.description ?? "Toll"}${note}`.slice(0, LIMITS.descriptionMax) }).where(eq(claimLines.id, m.lineId));
  }
  const matchedIds = matches.map((m) => m.lineId);
  if (matches.length) {
    // The statement is the receipt for every matched line: the original on the first, a copy of the record on each other line.
    const first = planned.find((p) => p.id === matches[0].lineId)!;
    await db.update(attachments).set({ claimId: first.claimId, claimLineId: matches[0].lineId, status: "linked" }).where(eq(attachments.id, att.id));
    for (const m of matches.slice(1)) {
      const row = planned.find((p) => p.id === m.lineId)!;
      await db.insert(attachments).values({ claimId: row.claimId, claimLineId: m.lineId, uploaderId: user.id, fileName: att.fileName, filePath: att.filePath, mime: att.mime, size: att.size, sha256: att.sha256, status: "linked", extracted: att.extracted });
    }
    for (const id of matchedClaimIds) {
      await recalcClaim(db, id);
      await runChecks(db, id);
    }
  }
  const matchedNote = matches.length ? `${matches.length} planned toll line${matches.length === 1 ? "" : "s"} matched to this statement` : "";
  const matchedClaimId = matches.length ? planned.find((p) => p.id === matches[0].lineId)!.claimId : null;
  if (matches.length && !rest.length) {
    revalidatePath(INBOX);
    go(`/claims/${matchedClaimId}`, "notice", `${matchedNote}. Check the amounts and submit.`);
  }

  const existing = await db
    .select({ date: claimLines.expenseDate, amount: claimLines.amountMyr, id: claimLines.id })
    .from(claimLines)
    .innerJoin(claims, eq(claims.id, claimLines.claimId))
    .where(and(eq(claims.claimantId, claimantId), ne(claims.status, "rejected"), eq(claimLines.categoryId, cat.id)));
  const { add, skipped } = dedupeEntries(rest, existing.filter((x) => !matchedIds.includes(x.id)));

  const claimLike = target.claim ?? { status: "draft" as const, submittedAt: null };
  const t = today();
  const usable = [];
  const refused: string[] = [];
  for (const e of add) {
    const w = lineWindow(target.job, claimLike, e.date);
    if (e.date > t) refused.push("is in the future");
    else if (!w.ok) refused.push(w.reason);
    else usable.push(e);
  }
  function back(msg: string): never {
    go(INBOX, "error", msg);
  }
  if (!usable.length && matches.length) {
    revalidatePath(INBOX);
    go(`/claims/${matchedClaimId}`, "notice", `${matchedNote}. The other charges on the statement were already claimed or are outside the project period. Check the amounts and submit.`);
  }
  if (!usable.length) {
    back(
      skipped.length && !refused.length
        ? `All ${skipped.length} toll and parking charges on this statement are already on your claims, so none were added.`
        : `No lines were added. ${refused.length} charge${refused.length === 1 ? " is" : "s are"} outside the project period or in the future${skipped.length ? `, and ${skipped.length} already claimed` : ""}.`,
    );
  }

  const claim = target.claim ?? (await target.create());
  const chargeable = isChargeableJob(target.job);
  let added = 0;
  const lineIds: number[] = [];
  let failure: string | null = null;
  for (const e of usable) {
    const r = await addClaimLine(db, { claimId: claim.id, expenseDate: e.date, categoryId: cat.id, description: e.description || (e.kind === "parking" ? "Parking" : "Toll"), amountRequested: e.amount, currency: "MYR", fxRate: 1, chargeable });
    if (r.ok) {
      added++;
      lineIds.push(r.lineId);
    } else failure ??= r.error;
  }
  if (!added) {
    if (!target.claim) await db.delete(claims).where(eq(claims.id, claim.id));
    back(failure ?? "No lines could be added.");
  }
  await recalcClaim(db, claim.id);
  // The statement is the receipt for every toll line made from it: the original goes on the first line, a copy of the record on each other line.
  if (lineIds.length) {
    // when planned lines already hold the original, every new line gets a copy of the record
    if (!matches.length) await db.update(attachments).set({ claimId: claim.id, claimLineId: lineIds[0], status: "linked" }).where(eq(attachments.id, att.id));
    for (const lineId of matches.length ? lineIds : lineIds.slice(1)) {
      await db.insert(attachments).values({ claimId: claim.id, claimLineId: lineId, uploaderId: user.id, fileName: att.fileName, filePath: att.filePath, mime: att.mime, size: att.size, sha256: att.sha256, status: "linked", extracted: att.extracted });
    }
  }
  await runChecks(db, claim.id);
  revalidatePath(INBOX);
  const bits = [...(matchedNote ? [matchedNote] : []), `${added} toll/parking line${added === 1 ? "" : "s"} added`];
  if (skipped.length) bits.push(`${skipped.length} skipped because already claimed`);
  const not = refused.length + (usable.length - added);
  if (not) bits.push(`${not} could not be added (outside the project period or not accepted)`);
  go(`/claims/${claim.id}`, "notice", `${bits.join(", ")}. Check the details and submit.`);
}
