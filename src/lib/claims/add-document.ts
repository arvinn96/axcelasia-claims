/**
 * Server-side only (database). Turning an uploaded document into claim lines. Shared by the upload inbox and the claim page's upload area.
 * - addOneDocument: one receipt/invoice → one line (details given by the person or read by AI).
 * - addTollStatement: a toll / e-wallet statement → one line per toll or parking charge on a known claim.
 * - autoFieldsFor: the line details the AI reading suggests for a document, or why it cannot be added by itself.
 */
import { and, eq, inArray, isNotNull, ne } from "drizzle-orm";
import type { DB } from "@/db";
import { attachments, categorySubtypes, claimLines, claims, expenseCategories, jobCodes, type User } from "@/db/schema";
import { today } from "@/lib/dates";
import { isRealDate, LIMITS, parseId } from "@/lib/claims/validate";
import { lineWindow } from "@/lib/claims/checks";
import { addClaimLine, recalcClaim } from "@/lib/claims/service";
import { resolveTarget, isChargeableJob } from "@/lib/claims/drafts";
import { dedupeEntries, matchPlannedTolls, tollEntries } from "@/lib/claims/inbox";
import { storedReading, type ReceiptFacts } from "@/lib/claims/receipt-reading";

export type AddOutcome = { ok: true; claimId: number } | { ok: false; error: string };

/** Add one inbox document to a claim as a line. Shared by the single "Add to claim" button and the bulk action. */
export async function addOneDocument(db: DB, user: User, f: (k: string) => string, attachmentId: unknown): Promise<AddOutcome> {
  const fail = (error: string): AddOutcome => ({ ok: false, error });
  const [att] = await db.select().from(attachments).where(and(eq(attachments.id, Number(attachmentId)), eq(attachments.uploaderId, user.id), eq(attachments.status, "unsorted")));
  if (!att) return fail("That document is no longer in your inbox.");

  const [catRaw, subRaw] = f("category").split(":");
  const categoryId = parseId(catRaw);
  const [cat] = categoryId ? await db.select().from(expenseCategories).where(eq(expenseCategories.id, categoryId)) : [];
  if (!cat || !cat.active || cat.unit !== "amount") return fail("Choose a category for this document.");
  const subs = await db.select().from(categorySubtypes).where(and(eq(categorySubtypes.categoryId, cat.id), eq(categorySubtypes.active, true)));
  const sub = subs.length ? subs.find((s) => s.id === parseId(subRaw)) : undefined;
  if (subs.length && !sub) return fail(`Choose the type of ${cat.name}.`);

  const date = f("date");
  if (!date) return fail("Enter the date of the expense.");
  if (!isRealDate(date)) return fail("Enter a real date.");
  const amount = Number(f("amount"));
  if (!(amount > 0) || amount > LIMITS.amountMax) return fail(`Enter an amount above zero and up to ${LIMITS.amountMax.toLocaleString("en-US")}.`);
  const currency = (f("currency") || "MYR").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return fail("Currency must be a 3-letter code such as MYR or USD.");
  const fxRate = currency === "MYR" ? 1 : Number(f("fxRate"));
  if (!(fxRate > 0) || fxRate > LIMITS.fxMax) return fail(`This document is in ${currency}. Enter the exchange rate to RM.`);
  const description = f("description").slice(0, LIMITS.descriptionMax);

  const target = await resolveTarget(db, user, f("target"));
  if (!target.ok) return fail(target.error);
  if ((cat.kind === "benefit") !== target.benefit) {
    return fail(target.benefit ? `${cat.name} is a project expense. Choose a project claim, or a different category.` : `${cat.name} is a staff benefit. Choose a staff-benefit claim, or a different category.`);
  }
  if (target.job) {
    const w = lineWindow(target.job, target.claim ?? { status: "draft", submittedAt: null }, date);
    if (!w.ok) return fail(w.reason);
  }

  const claim = target.claim ?? (await target.create());
  const r = await addClaimLine(db, {
    claimId: claim.id,
    expenseDate: date,
    categoryId: cat.id,
    subtypeId: sub?.id ?? null,
    description: description || null,
    amountRequested: amount,
    currency,
    fxRate,
    chargeable: isChargeableJob(target.job),
  });
  if (!r.ok) {
    if (!target.claim) await db.delete(claims).where(eq(claims.id, claim.id));
    return fail(r.error);
  }
  await db.update(attachments).set({ claimId: claim.id, claimLineId: r.lineId, status: "linked" }).where(eq(attachments.id, att.id));
  return { ok: true, claimId: claim.id };
}


export type AutoFields = { ok: true; fields: Record<string, string>; summary: string } | { ok: false; reason: string };

/**
 * The line details the AI reading suggests for one document going onto `claim`, or the reason the person must
 * fill them in (no category, wrong kind of claim, no date or amount, foreign currency, not an expense).
 */
export async function autoFieldsFor(db: DB, facts: ReceiptFacts | null, claim: { jobCodeId: number | null }): Promise<AutoFields> {
  if (!facts) return { ok: false, reason: "This document has not been read." };
  if (facts.documentType === "not_an_expense") return { ok: false, reason: "This doesn't look like an expense. Remove it, or fill in the details if it is one." };
  if (facts.documentType === "toll_statement" || facts.documentType === "ewallet_statement" || facts.documentType === "card_statement")
    return { ok: false, reason: "This is a statement with no toll or parking charges found. Upload the receipts, or fill in the expense yourself." };

  const benefitClaim = claim.jobCodeId === null;
  const [cat] = facts.categoryCode
    ? await db.select().from(expenseCategories).where(and(eq(expenseCategories.code, facts.categoryCode), eq(expenseCategories.active, true)))
    : [];
  if (!cat) return { ok: false, reason: "The AI couldn't tell which category this is. Choose one." };
  if ((cat.kind === "benefit") !== benefitClaim)
    return { ok: false, reason: `This looks like ${cat.name}, which goes on a ${cat.kind === "benefit" ? "staff-benefit" : "project"} claim. Choose another category, or remove it from this claim.` };
  if (cat.unit !== "amount") return { ok: false, reason: `This looks like ${cat.name}. Add it by hand with the distance or quantity.` };

  const subs = await db.select().from(categorySubtypes).where(and(eq(categorySubtypes.categoryId, cat.id), eq(categorySubtypes.active, true)));
  let sub = subs.find((s) => facts.subtypeName && s.name.toLowerCase() === facts.subtypeName.toLowerCase());
  if (!sub && subs.length === 1) sub = subs[0];
  if (subs.length && !sub) return { ok: false, reason: `Choose the type of ${cat.name}.` };

  if (!facts.date || !isRealDate(facts.date)) return { ok: false, reason: "No date could be read. Enter it." };
  if (!(facts.total && facts.total > 0)) return { ok: false, reason: "No amount could be read. Enter it." };
  const currency = (facts.currency || "MYR").toUpperCase();
  if (currency !== "MYR") return { ok: false, reason: `This receipt is in ${currency}. Enter the exchange rate to RM to add it.` };

  const description = (facts.description || facts.supplier || "").slice(0, LIMITS.descriptionMax);
  return {
    ok: true,
    fields: { category: sub ? `${cat.id}:${sub.id}` : String(cat.id), date: facts.date, amount: facts.total.toFixed(2), currency: "MYR", fxRate: "", description },
    summary: [sub ? `${cat.name} (${sub.name})` : cat.name, facts.supplier, `RM ${facts.total.toFixed(2)}`].filter(Boolean).join(" · "),
  };
}

export type TollOutcome = { ok: true; added: number; matched: number; skipped: number; refused: number } | { ok: false; reason: string };

/**
 * A toll / e-wallet statement on a known project claim: planned toll lines of that claim (from a site-visit plan)
 * take the statement's figure; other charges become new lines, skipping ones already claimed or outside the period.
 * The statement is the receipt of every line made from it.
 */
export async function addTollStatement(db: DB, user: User, att: typeof attachments.$inferSelect, claimId: number): Promise<TollOutcome> {
  const facts = storedReading(att.extracted).facts;
  const entries = tollEntries(facts?.entries);
  if (!entries.length) return { ok: false, reason: "No toll or parking charges were found on this statement." };
  const [claim] = await db.select().from(claims).where(eq(claims.id, claimId));
  if (!claim) return { ok: false, reason: "Claim not found." };
  const [job] = claim.jobCodeId ? await db.select().from(jobCodes).where(eq(jobCodes.id, claim.jobCodeId)) : [];
  if (!job) return { ok: false, reason: "Toll and parking go on a project claim, not a staff-benefit claim." };
  const [cat] = await db.select().from(expenseCategories).where(and(eq(expenseCategories.isToll, true), eq(expenseCategories.active, true), eq(expenseCategories.kind, "project")));
  if (!cat) return { ok: false, reason: "There is no parking and toll category set up. Ask an administrator." };

  const plannedRows = await db
    .select({ id: claimLines.id, date: claimLines.expenseDate, amount: claimLines.amountRequested, description: claimLines.description })
    .from(claimLines)
    .where(and(eq(claimLines.claimId, claim.id), eq(claimLines.categoryId, cat.id), isNotNull(claimLines.siteVisitPlanId)));
  const withEvidence = plannedRows.length
    ? new Set((await db.select({ id: attachments.claimLineId }).from(attachments).where(inArray(attachments.claimLineId, plannedRows.map((p) => p.id)))).map((a) => a.id))
    : new Set<number | null>();
  const planned = plannedRows.filter((p) => !withEvidence.has(p.id));
  const { matches, rest } = matchPlannedTolls(entries, planned.map((p) => ({ lineId: p.id, date: p.date, amount: p.amount })));
  for (const m of matches) {
    const row = planned.find((p) => p.id === m.lineId)!;
    const changed = Math.abs(m.amount - m.plannedAmount) > 0.004;
    const note = changed ? ` (planned RM ${m.plannedAmount.toFixed(2)}, changed to RM ${m.amount.toFixed(2)} from the statement)` : " (confirmed by statement)";
    await db.update(claimLines).set({ amountRequested: m.amount, description: `${row.description ?? "Toll"}${note}`.slice(0, LIMITS.descriptionMax) }).where(eq(claimLines.id, m.lineId));
  }

  const existing = await db
    .select({ date: claimLines.expenseDate, amount: claimLines.amountMyr, id: claimLines.id })
    .from(claimLines)
    .innerJoin(claims, eq(claims.id, claimLines.claimId))
    .where(and(eq(claims.claimantId, claim.claimantId), ne(claims.status, "rejected"), eq(claimLines.categoryId, cat.id)));
  const matchedIds = matches.map((m) => m.lineId);
  const { add, skipped } = dedupeEntries(rest, existing.filter((x) => !matchedIds.includes(x.id)));
  const t = today();
  let refused = 0;
  const lineIds: number[] = [];
  for (const e of add) {
    if (e.date > t || !lineWindow(job, claim, e.date).ok) {
      refused++;
      continue;
    }
    const r = await addClaimLine(db, { claimId: claim.id, expenseDate: e.date, categoryId: cat.id, description: e.description || (e.kind === "parking" ? "Parking" : "Toll"), amountRequested: e.amount, currency: "MYR", fxRate: 1, chargeable: isChargeableJob(job) });
    if (r.ok) lineIds.push(r.lineId);
    else refused++;
  }
  if (!matches.length && !lineIds.length) {
    return {
      ok: false,
      reason: skipped.length && !refused
        ? `All ${skipped.length} toll and parking charges on this statement are already claimed.`
        : `No charges could be added: ${refused} outside the project period or in the future${skipped.length ? `, ${skipped.length} already claimed` : ""}.`,
    };
  }
  const evidenceLines = [...matchedIds, ...lineIds];
  await db.update(attachments).set({ claimId: claim.id, claimLineId: evidenceLines[0], status: "linked" }).where(eq(attachments.id, att.id));
  for (const lineId of evidenceLines.slice(1)) {
    await db.insert(attachments).values({ claimId: claim.id, claimLineId: lineId, uploaderId: user.id, fileName: att.fileName, filePath: att.filePath, mime: att.mime, size: att.size, sha256: att.sha256, status: "linked", extracted: att.extracted });
  }
  await recalcClaim(db, claim.id);
  return { ok: true, added: lineIds.length, matched: matches.length, skipped: skipped.length, refused };
}
