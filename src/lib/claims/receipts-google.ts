import "server-only";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { DB } from "@/db";
import { attachments, categorySubtypes, claims, clientSites, clients, expenseCategories, streams } from "@/db/schema";
import { readStored } from "@/lib/storage";
import { processExpense } from "@/lib/google/documentai";
import { extractDocument, type ExtractContext } from "@/lib/google/gemini";
import { getIntegration } from "@/lib/integrations";
import { jobPhase, myJobCodes } from "@/lib/jobcodes";
import { today } from "@/lib/dates";
import { geminiFacts, receiptFacts } from "./receipt-reading";
import { readingProvider } from "./reading-provider";

type Attachment = typeof attachments.$inferSelect;
const READABLE = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"];

/** What Gemini needs to know to suggest a category and job code for this person. */
export async function buildContext(db: DB, userId: number): Promise<ExtractContext> {
  const cats = await db.select().from(expenseCategories).where(eq(expenseCategories.active, true)).orderBy(asc(expenseCategories.sortOrder));
  const subs = await db.select().from(categorySubtypes).where(eq(categorySubtypes.active, true)).orderBy(asc(categorySubtypes.sortOrder));
  const open = (await myJobCodes(db, userId)).filter((j) => ["active", "buffer"].includes(jobPhase(j)));
  const clientNames = new Map(
    (await db.select({ streamId: streams.id, name: clients.name }).from(streams).innerJoin(clients, eq(clients.id, streams.clientId))).map((r) => [r.streamId, r.name]),
  );
  const sites = open.length ? await db.select().from(clientSites).where(inArray(clientSites.jobCodeId, open.map((j) => j.id))) : [];
  return {
    today: today(),
    categories: cats
      .filter((c) => c.unit === "amount")
      .map((c) => ({ code: c.code, name: c.name, kind: c.kind, subtypes: subs.filter((s) => s.categoryId === c.id).map((s) => s.name) })),
    jobs: open.map((j) =>
      j.confidential
        ? { code: j.code, name: j.codeName ?? j.code, client: null }
        : { code: j.code, name: j.name, client: clientNames.get(j.streamId) ?? null, sites: sites.filter((s) => s.jobCodeId === j.id).map((s) => `${s.label}, ${s.address}`.slice(0, 200)) },
    ),
  };
}

/** Read one stored file now and save the outcome (facts, or the failure) on the attachment. Returns false when nothing is set up. */
export async function readAttachment(db: DB, a: Attachment, ctx: ExtractContext): Promise<boolean> {
  const provider = await readingProvider(db);
  if (!provider || !a.mime || !READABLE.includes(a.mime)) return false;
  let extracted: object;
  try {
    const file = await readStored(a.filePath);
    if (provider === "gemini") {
      const model = (await getIntegration(db, "GEMINI_MODEL")) || "gemini-3.6-flash";
      extracted = geminiFacts(await extractDocument(db, file, a.mime, ctx), model);
    } else {
      extracted = receiptFacts(await processExpense(file, a.mime));
    }
  } catch (e) {
    const message = e instanceof Error ? e.message.slice(0, 300) : "unknown error";
    extracted = { source: provider, error: message, at: new Date().toISOString() };
  }
  await db.update(attachments).set({ extracted }).where(eq(attachments.id, a.id));
  return true;
}

/** Read documents one after another (each limited to 30 seconds by the Gemini call). */
export async function readDocuments(db: DB, docs: Attachment[], userId: number): Promise<void> {
  if (!docs.length || !(await readingProvider(db))) return;
  const ctx = await buildContext(db, userId);
  for (const a of docs) await readAttachment(db, a, ctx);
}

/**
 * Read every receipt on this claim that has not been read yet. Results (or the failure reason)
 * are stored in attachments.extracted, so each file is sent once.
 */
export async function readUnreadReceipts(db: DB, claimId: number): Promise<void> {
  if (!(await readingProvider(db))) return;
  const [claim] = await db.select().from(claims).where(eq(claims.id, claimId));
  if (!claim) return;
  const unread = await db
    .select()
    .from(attachments)
    .where(and(eq(attachments.claimId, claimId), eq(attachments.status, "linked"), isNull(attachments.extracted), inArray(attachments.mime, READABLE)));
  await readDocuments(db, unread, claim.claimantId);
}
