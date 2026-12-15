/**
 * Pure helpers for reading documents with Google Gemini: what we ask for, and how we check what comes back.
 * No network and no database here, so everything is unit-tested with recorded sample responses.
 */
import { z } from "zod";
import { isRealDate } from "@/lib/claims/validate";

export const DOCUMENT_TYPES = ["receipt", "invoice", "toll_statement", "ewallet_statement", "card_statement", "hotel_folio", "boarding_pass", "not_an_expense", "other"] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];
export const ENTRY_KINDS = ["toll", "parking", "other"] as const;

export type ExtractContext = {
  /** Today's date, YYYY-MM-DD. */
  today: string;
  /** Categories the system knows (amount-based ones). */
  categories: Array<{ code: string; name: string; kind: "project" | "benefit"; subtypes?: string[] }>;
  /** The user's open job codes. Confidential jobs are passed with their code name only. */
  jobs: Array<{ code: string; name: string; client: string | null; sites?: string[] }>;
};

export type StatementEntry = { date: string; description: string; amount: number; kind: "toll" | "parking" | "other" };

export type GeminiExtraction = {
  documentType: DocumentType;
  supplier: string | null;
  date: string | null;
  total: number | null;
  currency: string | null;
  tax: number | null;
  categoryCode: string | null;
  subtypeName: string | null;
  suggestedJobCode: string | null;
  description: string | null;
  confidence: number | null;
  entries: StatementEntry[];
};

export class GeminiError extends Error {}

const MAX_ENTRIES = 300;

/** The JSON Schema we send so Gemini answers in a fixed shape (we still validate everything that comes back). */
export const RESPONSE_JSON_SCHEMA = {
  type: "object",
  properties: {
    documentType: { type: "string", enum: [...DOCUMENT_TYPES] },
    supplier: { type: ["string", "null"] },
    date: { type: ["string", "null"], description: "YYYY-MM-DD" },
    total: { type: ["number", "null"] },
    currency: { type: ["string", "null"], description: "ISO 4217, e.g. MYR" },
    tax: { type: ["number", "null"] },
    categoryCode: { type: ["string", "null"] },
    subtypeName: { type: ["string", "null"] },
    suggestedJobCode: { type: ["string", "null"] },
    description: { type: ["string", "null"] },
    confidence: { type: "number" },
    entries: {
      type: "array",
      items: {
        type: "object",
        properties: {
          date: { type: "string" },
          description: { type: "string" },
          amount: { type: "number" },
          kind: { type: "string", enum: [...ENTRY_KINDS] },
        },
        required: ["date", "description", "amount", "kind"],
      },
    },
  },
  required: ["documentType", "confidence", "entries"],
} as const;

export function buildPrompt(ctx: ExtractContext, withSchemaText = false): string {
  const cats = ctx.categories
    .map((c) => `- ${c.code}: ${c.name} (${c.kind === "benefit" ? "staff benefit" : "project expense"})${c.subtypes?.length ? `; types: ${c.subtypes.join(", ")}` : ""}`)
    .join("\n");
  const jobs = ctx.jobs.length
    ? ctx.jobs.map((j) => `- ${j.code}: ${j.name}${j.client ? `; client: ${j.client}` : ""}${j.sites?.length ? `; sites: ${j.sites.join(" | ")}` : ""}`).join("\n")
    : "(none)";
  return [
    "You read business expense documents (receipts, invoices, statements) for a consulting firm in Malaysia. Read the attached document and answer with JSON only.",
    `Today's date is ${ctx.today}. Malaysian dates are written day/month/year. Return dates as YYYY-MM-DD.`,
    "Rules:",
    "- documentType is one of: " + DOCUMENT_TYPES.join(", ") + ". Use not_an_expense for documents that are not an expense (e.g. a letter, a photo, a contract).",
    "- total is the final amount paid, including tax, as a plain number (no currency symbol, no thousands separator). RM means MYR. Use null if you cannot find it. Never guess.",
    "- supplier is the shop or company name. tax is the tax/SST amount if shown, else null.",
    "- description is a short plain-English summary of what was bought (at most 12 words).",
    "- categoryCode must be exactly one of the codes below, or null if none fits clearly. If the category has types, put the matching one in subtypeName, else null.",
    "- suggestedJobCode must be one of the job codes below, and only when the document clearly refers to that client, company name or site address; otherwise null.",
    "- For toll, e-wallet or card statements, list each individual toll or parking charge in entries (date, description such as the plaza or car park name, amount, kind = toll, parking or other). Skip top-ups, balances and payments. For other documents entries is an empty array.",
    "- confidence is a number from 0 to 1 for how sure you are of the total and date.",
    "",
    "Categories:",
    cats || "(none)",
    "",
    "Open job codes:",
    jobs,
    ...(withSchemaText ? ["", "Answer with a single JSON object with exactly these keys: documentType, supplier, date, total, currency, tax, categoryCode, subtypeName, suggestedJobCode, description, confidence, entries."] : []),
  ].join("\n");
}

const text = (max: number) =>
  z
    .unknown()
    .transform((v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null));
const money = z.unknown().transform((v) => {
  const n = typeof v === "number" ? v : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= 1e9 ? Math.round(n * 100) / 100 : null;
});

const entrySchema = z.object({
  date: z.unknown(),
  description: z.unknown(),
  amount: money,
  kind: z.unknown(),
});

/**
 * Check the JSON Gemini returned. Fields that are wrong become null (never trusted), the document type falls
 * back to "other". Throws GeminiError only when the answer is not a JSON object at all.
 */
export function validateExtraction(raw: unknown, ctx: Pick<ExtractContext, "categories" | "jobs">): GeminiExtraction {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new GeminiError("Gemini's answer was not in the expected format.");
  const r = raw as Record<string, unknown>;

  const documentType = (DOCUMENT_TYPES as readonly string[]).includes(r.documentType as string) ? (r.documentType as DocumentType) : "other";
  const date = isRealDate(r.date) ? r.date : null;
  const cur = typeof r.currency === "string" ? r.currency.trim().toUpperCase().replace(/^RM$/, "MYR") : "";
  const currency = /^[A-Z]{3}$/.test(cur) ? cur : null;
  const cat = ctx.categories.find((c) => c.code === r.categoryCode) ?? null;
  const subtypeName = cat ? (cat.subtypes?.find((s) => s.toLowerCase() === String(r.subtypeName ?? "").trim().toLowerCase()) ?? null) : null;
  const job = ctx.jobs.find((j) => j.code === r.suggestedJobCode) ?? null;
  const conf = typeof r.confidence === "number" && Number.isFinite(r.confidence) ? Math.min(1, Math.max(0, r.confidence)) : null;

  const entries: StatementEntry[] = [];
  if (Array.isArray(r.entries)) {
    for (const e of r.entries.slice(0, MAX_ENTRIES)) {
      const p = entrySchema.safeParse(e);
      if (!p.success) continue;
      const amount = p.data.amount;
      if (!isRealDate(p.data.date) || amount === null || amount <= 0) continue;
      const description = text(200).parse(p.data.description) ?? "";
      const kind = (ENTRY_KINDS as readonly string[]).includes(p.data.kind as string) ? (p.data.kind as StatementEntry["kind"]) : "other";
      entries.push({ date: p.data.date, description, amount, kind });
    }
  }

  return {
    documentType,
    supplier: text(200).parse(r.supplier),
    date,
    total: money.parse(r.total),
    currency,
    tax: money.parse(r.tax),
    categoryCode: cat?.code ?? null,
    subtypeName,
    suggestedJobCode: job?.code ?? null,
    description: text(300).parse(r.description),
    confidence: conf,
    entries,
  };
}

/** Pull the answer text out of a generateContent response and parse it as JSON. */
export function parseGeminiResponse(body: unknown, ctx: Pick<ExtractContext, "categories" | "jobs">): GeminiExtraction {
  return validateExtraction(parseJsonAnswer(body), ctx);
}

export function answerText(body: unknown): string {
  const b = body as {
    promptFeedback?: { blockReason?: string };
    candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
  };
  if (b?.promptFeedback?.blockReason) throw new GeminiError(`Google declined to read this document (${b.promptFeedback.blockReason.toLowerCase().replace(/_/g, " ")}).`);
  const cand = b?.candidates?.[0];
  const t = (cand?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("").trim();
  if (!t) throw new GeminiError(cand?.finishReason && cand.finishReason !== "STOP" ? `Google returned no answer (${cand.finishReason.toLowerCase().replace(/_/g, " ")}).` : "Google returned an empty answer.");
  return t;
}

export function parseJsonAnswer(body: unknown): unknown {
  let t = answerText(body);
  const fenced = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) t = fenced[1];
  try {
    return JSON.parse(t);
  } catch {
    throw new GeminiError("Gemini's answer could not be understood.");
  }
}

/** Turn an HTTP error from Google into a sentence an office user can act on. Never includes the key. */
export function explainHttpError(status: number, message: string | undefined): string {
  const m = (message ?? "").toLowerCase();
  if (status === 400 && (m.includes("api key not valid") || m.includes("api_key_invalid") || m.includes("api key"))) return "Google rejected the API key. Check that it was copied completely.";
  if (status === 400 && m.includes("location")) return "Google's Gemini API is not available from this server's location.";
  if (status === 401 || status === 403) return "Google refused the request. The key may be wrong, restricted, or the Gemini API may not be enabled for its project.";
  if (status === 404) return "Google does not know that Gemini model name. Check the model on the Integrations page.";
  if (status === 429) return "Google says the usage limit was reached. Try again in a minute, or check billing and quota in Google AI Studio.";
  if (status >= 500) return "Google's service had a problem. Try again in a moment.";
  return `Google returned error ${status}. Check the selected model and project configuration.`;
}
