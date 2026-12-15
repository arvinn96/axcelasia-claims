import type { DocAiEntity } from "@/lib/google/documentai";
import { round2 } from "@/lib/money";
import type { DocumentType, GeminiExtraction, StatementEntry } from "@/lib/google/gemini-parse";

/** What we keep from a document read by Gemini or Google Document AI (stored in attachments.extracted). */
export type ReceiptFacts = {
  source: "google_docai" | "gemini";
  supplier: string | null;
  date: string | null; // YYYY-MM-DD
  total: number | null;
  currency: string | null;
  tax: number | null;
  confidence: number | null; // of the total amount
  // Only present when read by Gemini:
  documentType?: DocumentType;
  categoryCode?: string | null;
  subtypeName?: string | null;
  suggestedJobCode?: string | null;
  description?: string | null;
  entries?: StatementEntry[];
  model?: string;
  at?: string;
};

/** What is stored when reading failed. */
export type ReadFailure = { source: "google_docai" | "gemini"; error: string; at?: string };

/** Types of document whose total is not one expense, so it cannot be compared with a single line. */
const NOT_A_SINGLE_RECEIPT: DocumentType[] = ["toll_statement", "ewallet_statement", "card_statement", "not_an_expense"];
export const isComparable = (f: Pick<ReceiptFacts, "documentType">) => !f.documentType || !NOT_A_SINGLE_RECEIPT.includes(f.documentType);

/** Facts from a validated Gemini reading. */
export function geminiFacts(x: GeminiExtraction, model: string, at = new Date().toISOString()): ReceiptFacts {
  return {
    source: "gemini",
    supplier: x.supplier,
    date: x.date,
    total: x.total,
    currency: x.currency,
    tax: x.tax,
    confidence: x.confidence,
    documentType: x.documentType,
    categoryCode: x.categoryCode,
    subtypeName: x.subtypeName,
    suggestedJobCode: x.suggestedJobCode,
    description: x.description,
    entries: x.entries,
    model,
    at,
  };
}

/** Read what is stored in attachments.extracted, safely. */
export function storedReading(extracted: unknown): { facts: ReceiptFacts | null; error: string | null } {
  if (!extracted || typeof extracted !== "object") return { facts: null, error: null };
  const e = extracted as Record<string, unknown>;
  if (typeof e.error === "string") return { facts: null, error: e.error };
  if (e.source !== "gemini" && e.source !== "google_docai") return { facts: null, error: null };
  return { facts: e as unknown as ReceiptFacts, error: null };
}

function money(e: DocAiEntity | undefined): { amount: number; currency: string | null } | null {
  if (!e) return null;
  const m = e.normalizedValue?.moneyValue;
  if (m && (m.units !== undefined || m.nanos !== undefined)) {
    return { amount: round2(Number(m.units ?? 0) + (m.nanos ?? 0) / 1e9), currency: m.currencyCode ?? null };
  }
  const n = Number(String(e.mentionText ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? { amount: round2(n), currency: null } : null;
}

function date(e: DocAiEntity | undefined): string | null {
  const d = e?.normalizedValue?.dateValue;
  if (d?.year && d.month && d.day) return `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
  const t = e?.normalizedValue?.text;
  return t && /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null;
}

/** Turn Expense Parser entities into the few facts the checks need. Pure, unit-tested. */
export function receiptFacts(entities: DocAiEntity[]): ReceiptFacts {
  const first = (type: string) => entities.find((e) => e.type === type);
  const total = money(first("total_amount"));
  const currencyEntity = first("currency");
  return {
    source: "google_docai",
    supplier: first("supplier_name")?.mentionText?.trim() || null,
    date: date(first("receipt_date")) ?? date(first("purchase_date")),
    total: total?.amount ?? null,
    currency: total?.currency ?? currencyEntity?.normalizedValue?.text ?? currencyEntity?.mentionText?.trim() ?? null,
    tax: money(first("total_tax_amount"))?.amount ?? null,
    confidence: first("total_amount")?.confidence ?? null,
  };
}

export type ReceiptComparison = { result: "green" | "amber" | "red"; message: string };

/**
 * Compare what the receipt says with what was typed on the line.
 * Several receipts on one line (e.g. hotel folio + card slip) are summed only when they share a date; otherwise the largest is used.
 */
export function compareReceipt(
  line: { amountRequested: number; currency: string; expenseDate: string },
  receipts: ReceiptFacts[],
  fmt: (n: number, currency: string) => string,
): ReceiptComparison | null {
  const read = receipts.filter((r) => r.total !== null);
  if (!read.length) return null;
  const total = round2(Math.max(...read.map((r) => r.total!)));
  const rc = read.find((r) => r.currency)?.currency ?? line.currency;
  const dates = read.map((r) => r.date).filter(Boolean) as string[];
  const supplier = read.find((r) => r.supplier)?.supplier;
  const from = supplier ? ` from ${supplier}` : "";

  if (rc.toUpperCase() !== line.currency.toUpperCase()) {
    return { result: "amber", message: `Receipt${from} is in ${rc}, but the line is in ${line.currency}.` };
  }
  const diff = round2(line.amountRequested - total);
  if (diff > 0.01) {
    return { result: "red", message: `Receipt${from} shows ${fmt(total, rc)}, but the line claims ${fmt(line.amountRequested, line.currency)}.` };
  }
  if (dates.length && !dates.includes(line.expenseDate)) {
    return { result: "amber", message: `Receipt${from} is dated ${dates[0]}, but the line is dated ${line.expenseDate}.` };
  }
  return { result: "green", message: `Receipt${from} matches: ${fmt(total, rc)}${dates[0] ? ` on ${dates[0]}` : ""}.` };
}
