import { inflateRawSync } from "node:zlib";
import { z } from "zod";
import type { DB } from "@/db";
import { getIntegration } from "@/lib/integrations";
import { answerText, explainHttpError, GeminiError } from "@/lib/google/gemini-parse";

/**
 * Proposing policy rules from an uploaded policy document with Gemini.
 * The Gemini call is a parameter (`GeminiCall`) so tests can inject a recorded response.
 */

export const RULE_TYPES = ["rate_per_unit", "cap_per_transaction", "cap_per_day", "cap_per_month", "cap_per_year", "receipt_threshold", "not_claimable"] as const;
export type RuleType = (typeof RULE_TYPES)[number];

export type RulesContext = {
  categories: Array<{ id: number; code: string; name: string; unit: string; subtypes: Array<{ id: number; name: string }> }>;
  grades: string[];
};

export type ProposedRule = {
  categoryId: number;
  subtypeId: number | null;
  grade: string | null;
  ruleType: RuleType;
  amount: number | null;
  clauseRef: string | null;
  sourceText: string;
};

export type GeminiPart = { inline_data: { mime_type: string; data: string } } | { text: string };
/** Sends parts to Gemini and returns the raw response body (as Google's generateContent returns it). */
export type GeminiCall = (parts: GeminiPart[]) => Promise<unknown>;

const MAX_BYTES = 14 * 1024 * 1024;
const MAX_RULES = 300;

const RULE_TYPE_HELP: Record<RuleType, string> = {
  rate_per_unit: "a fixed rate per unit (RM per km, or RM per day)",
  cap_per_transaction: "the most that can be claimed for one receipt or transaction",
  cap_per_day: "the most per day",
  cap_per_month: "the most per month",
  cap_per_year: "the most per year",
  receipt_threshold: "claims above this amount need a receipt",
  not_claimable: "the policy says this cannot be claimed (no amount)",
};

export function buildRulesPrompt(ctx: RulesContext, documentText?: string): string {
  const cats = ctx.categories
    .map((c) => `- ${c.code}: ${c.name} (unit: ${c.unit})${c.subtypes.length ? `; sub-types (zones): ${c.subtypes.map((s) => `"${s.name}"`).join(", ")}` : ""}`)
    .join("\n");
  return [
    "You are reading a company expense policy. Extract every rule that sets an amount limit, a rate, a receipt threshold or says something cannot be claimed, as a structured table.",
    "Currency is Malaysian ringgit (RM). Only use the categories listed below; ignore anything that fits none of them.",
    `Categories:\n${cats}`,
    `Grades used in the company: ${ctx.grades.length ? ctx.grades.map((g) => `"${g}"`).join(", ") : "(none listed)"}. Use null for a rule that applies to everyone.`,
    `Rule types:\n${RULE_TYPES.map((t) => `- ${t}: ${RULE_TYPE_HELP[t]}`).join("\n")}`,
    'Answer with JSON only: {"rules":[{"categoryCode":string,"subtypeName":string|null,"grade":string|null,"ruleType":string,"amount":number|null,"clauseRef":string|null,"sourceText":string}]}.',
    "amount is the number in RM without the currency (null only for not_claimable). clauseRef is the clause or section number as printed (for example \"4.2\"). sourceText is the exact wording from the policy that the rule comes from, copied word for word; never paraphrase it.",
    "Do not invent rules. If the document has no usable rules, answer {\"rules\":[]}.",
    documentText ? `\nThe policy text follows.\n\n${documentText}` : "",
  ].join("\n\n");
}

const rawRule = z.object({
  categoryCode: z.string(),
  subtypeName: z.string().nullish(),
  grade: z.string().nullish(),
  ruleType: z.string(),
  amount: z.union([z.number(), z.string()]).nullish(),
  clauseRef: z.string().nullish(),
  sourceText: z.string().nullish(),
});

const clean = (s: string | null | undefined, max: number) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};

/**
 * Check what Gemini returned. Only known categories, sub-types and rule types, finite non-negative amounts.
 * Anything else is skipped and counted, never guessed.
 */
export function validateProposedRules(raw: unknown, ctx: RulesContext): { rules: ProposedRule[]; skipped: number } {
  const list = Array.isArray(raw) ? raw : (raw as { rules?: unknown } | null)?.rules;
  if (!Array.isArray(list)) throw new GeminiError("Gemini's answer did not contain a list of rules.");
  const byCode = new Map(ctx.categories.map((c) => [c.code.toUpperCase(), c]));
  const gradeByLower = new Map(ctx.grades.map((g) => [g.toLowerCase(), g]));
  const rules: ProposedRule[] = [];
  let skipped = 0;
  for (const item of list.slice(0, MAX_RULES)) {
    const p = rawRule.safeParse(item);
    if (!p.success) { skipped++; continue; }
    const r = p.data;
    const cat = byCode.get(r.categoryCode.trim().toUpperCase());
    const ruleType = RULE_TYPES.find((t) => t === r.ruleType.trim());
    if (!cat || !ruleType) { skipped++; continue; }
    let subtypeId: number | null = null;
    const subName = clean(r.subtypeName, 200);
    if (subName) {
      const st = cat.subtypes.find((s) => s.name.toLowerCase() === subName.toLowerCase());
      if (!st) { skipped++; continue; }
      subtypeId = st.id;
    }
    // A grade the company does not use is kept as written so the admin can see and fix it.
    const g = clean(r.grade, 32);
    const grade = g ? (gradeByLower.get(g.toLowerCase()) ?? g) : null;
    let amount: number | null = null;
    if (ruleType !== "not_claimable") {
      const n = typeof r.amount === "number" ? r.amount : typeof r.amount === "string" && r.amount.trim() !== "" ? Number(r.amount.replace(/[, ]|^RM/gi, "")) : NaN;
      if (!Number.isFinite(n) || n < 0 || n > 10_000_000) { skipped++; continue; }
      amount = Math.round(n * 10000) / 10000;
    }
    const sourceText = clean(r.sourceText, 2000);
    if (!sourceText) { skipped++; continue; } // a rule without the policy wording cannot be checked by the reviewer
    rules.push({ categoryId: cat.id, subtypeId, grade, ruleType, amount, clauseRef: clean(r.clauseRef, 80), sourceText });
  }
  return { rules, skipped: skipped + Math.max(0, list.length - MAX_RULES) };
}

/** Plain text of a .docx (word/document.xml inside the zip). No library needed. */
export function extractDocxText(buf: Buffer): string {
  // Find the end-of-central-directory record, then walk the central directory.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new GeminiError("This Word file could not be opened.");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && p + 46 <= buf.length && buf.readUInt32LE(p) === 0x02014b50; n++) {
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    if (name === "word/document.xml") {
      const dataStart = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(dataStart, dataStart + csize);
      const xml = (method === 0 ? data : inflateRawSync(data)).toString("utf8");
      return xmlToText(xml);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw new GeminiError("This Word file has no readable text.");
}

function xmlToText(xml: string): string {
  const ent: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  return xml
    .replace(/<w:tab\s*\/>/g, "\t")
    .replace(/<w:br\s*\/>/g, "\n")
    .replace(/<\/w:tc>/g, " | ")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
      if (e[0] === "#") {
        const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : "";
      }
      return ent[e.toLowerCase()] ?? "";
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const mimeFor = (name: string) => (/\.pdf$/i.test(name) ? "application/pdf" : /\.docx$/i.test(name) ? "docx" : /\.doc$/i.test(name) ? "doc" : null);

/** Build the Gemini request for an uploaded policy file, ask, and validate the answer. */
export async function proposeRules(file: Buffer, fileName: string, ctx: RulesContext, call: GeminiCall): Promise<{ rules: ProposedRule[]; skipped: number }> {
  if (file.length > MAX_BYTES) throw new GeminiError("The policy document is too large to read (limit 14 MB).");
  const kind = mimeFor(fileName);
  if (!kind) throw new GeminiError("Only PDF and Word (.docx) policy documents can be read. Upload one of those, or type the rules in.");
  if (kind === "doc") throw new GeminiError("Old Word (.doc) files cannot be read. Save it as .docx or PDF and upload it again.");
  const parts: GeminiPart[] =
    kind === "docx"
      ? [{ text: buildRulesPrompt(ctx, extractDocxText(file)) }]
      : [{ inline_data: { mime_type: "application/pdf", data: file.toString("base64") } }, { text: buildRulesPrompt(ctx) }];
  const body = await call(parts);
  let t = answerText(body);
  const fenced = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) t = fenced[1];
  let json: unknown;
  try {
    json = JSON.parse(t);
  } catch {
    throw new GeminiError("Gemini's answer could not be understood.");
  }
  return validateProposedRules(json, ctx);
}

/** The real call: Gemini with the saved key. A longer timeout than receipts because policies are long. */
export function liveGeminiCall(db: DB): GeminiCall {
  return async (parts) => {
    const key = await getIntegration(db, "GEMINI_API_KEY");
    if (!key) throw new GeminiError("Gemini is not set up. Add the Gemini key on Admin → Integrations.");
    const model = (await getIntegration(db, "GEMINI_MODEL")) || "gemini-3.6-flash";
    const body = JSON.stringify({ contents: [{ parts }], generationConfig: { responseMimeType: "application/json", temperature: 0 } });
    const attempt = async () => {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 120_000);
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": key },
          body,
          signal: ctl.signal,
        });
        let json: unknown = null;
        try { json = await res.json(); } catch { /* not JSON */ }
        return { status: res.status, json };
      } catch (e) {
        throw new GeminiError(e instanceof Error && e.name === "AbortError" ? "Google did not answer within 2 minutes." : "Could not reach Google (network error). Check the server's internet connection.");
      } finally {
        clearTimeout(timer);
      }
    };
    let r = await attempt();
    if (r.status === 429 || r.status >= 500) {
      await new Promise((ok) => setTimeout(ok, 1500));
      r = await attempt();
    }
    if (r.status < 200 || r.status >= 300) {
      const msg = (r.json as { error?: { message?: string } } | null)?.error?.message;
      throw new GeminiError(explainHttpError(r.status, msg?.split(key).join("…")));
    }
    return r.json;
  };
}
