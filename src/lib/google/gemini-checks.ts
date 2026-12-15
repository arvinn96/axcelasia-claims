/**
 * Pure helpers for the AI policy-fit and job-fit checks: what we ask Gemini, and how we check what comes back.
 * No network and no database, so everything is unit-tested with recorded responses.
 */
import { GeminiError, parseJsonAnswer } from "./gemini-parse";

export type CheckLineFacts = {
  lineId: number;
  date: string;
  weekday: string;
  category: string;
  subtype: string | null;
  amountRm: number;
  claimableRm: number;
  quantity: string | null;
  description: string | null;
  calcNote: string | null;
  receipts: Array<{ supplier: string | null; total: number | null; currency: string | null; date: string | null; description: string | null }>;
};

export type PolicyClause = { clauseRef: string | null; category: string; text: string };

export type CheckContext = {
  /** "Claims policy v3, effective 1 Jan 2026" */
  policyTitle: string;
  clauses: PolicyClause[];
  /** Relevant text of the uploaded policy document, if it could be read as text. */
  documentExcerpt: string | null;
  /** Project claims only. For confidential jobs the client name and addresses are left out. */
  job: { code: string; name: string; client: string | null; sites: string[] } | null;
  lines: CheckLineFacts[];
};

export type AiResult = "green" | "amber" | "red";
export type AiLineCheck = {
  lineId: number;
  policyFit: { result: AiResult; reason: string; clause: string | null } | null;
  jobFit: { result: AiResult; reason: string } | null;
};

const MAX_REASON = 300;
const MAX_DOC_CHARS = 12_000;

export const CHECKS_JSON_SCHEMA_TEXT = `{"lines":[{"lineId":number,"policyFit":{"result":"green"|"amber"|"red","reason":"one sentence","clause":"clause reference or null"},"jobFit":{"result":"green"|"amber"|"red","reason":"one sentence"}}]}`;

export function buildChecksPrompt(c: CheckContext): string {
  const clauses = c.clauses.length
    ? c.clauses.map((x) => `- [${x.clauseRef ?? "no clause number"}] (${x.category}) ${x.text}`).join("\n")
    : "(no clause wording is stored; rely on the policy document if attached)";
  const job = c.job
    ? `Job: ${c.job.code} ${c.job.name}${c.job.client ? `; client: ${c.job.client}` : ""}${c.job.sites.length ? `; client sites: ${c.job.sites.join(" | ")}` : ""}`
    : "This is a staff benefit claim (no client job).";
  const lines = c.lines
    .map((l) => {
      const r = l.receipts.length
        ? ` Receipt read as: ${l.receipts.map((x) => `${x.supplier ?? "unknown supplier"}${x.total != null ? ` ${x.currency ?? "MYR"} ${x.total}` : ""}${x.date ? ` on ${x.date}` : ""}${x.description ? ` (${x.description})` : ""}`).join("; ")}.`
        : " No receipt read.";
      return `- lineId ${l.lineId}: ${l.date} (${l.weekday}) ${l.category}${l.subtype ? ` / ${l.subtype}` : ""}; claimed RM ${l.amountRm.toFixed(2)}, claimable RM ${l.claimableRm.toFixed(2)}${l.quantity ? `; quantity ${l.quantity}` : ""}; description: ${l.description ?? "none"}${l.calcNote ? `; calculation note: ${l.calcNote}` : ""}.${r}`;
    })
    .join("\n");
  return [
    "You review staff expense claims for a Malaysian consulting firm. Be concise and fair; staff are trusted, so only flag real concerns.",
    `Policy in force: ${c.policyTitle}.`,
    "Policy clauses:",
    clauses,
    c.documentExcerpt ? `Extract from the uploaded policy document:\n"""\n${c.documentExcerpt.slice(0, MAX_DOC_CHARS)}\n"""` : "",
    job,
    "Claim lines:",
    lines,
    "",
    "For each line decide:",
    "1. policyFit: does the line fit the judgment-based clauses of the policy (what is allowed, business purpose, entertainment or personal-looking items, approvals needed)? Numeric caps are already applied by the system, so do not repeat them. green = fits; amber = doubtful or needs a note; red = clearly not allowed.",
    c.job ? "2. jobFit: is the place or merchant plausible for this client and job (for example parking in Penang for a client in Kuala Lumpur)? green = plausible; amber = doubtful, explain." : "2. jobFit: omit for staff benefit claims.",
    "Use one sentence for each reason. Quote the clause reference in policyFit.clause when you rely on one, else null.",
    `Answer with JSON only, in this shape: ${CHECKS_JSON_SCHEMA_TEXT}. Include every lineId once.`,
  ]
    .filter(Boolean)
    .join("\n");
}

const oneSentence = (s: unknown): string | null => {
  if (typeof s !== "string") return null;
  const t = s.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, MAX_REASON) : null;
};
const result = (r: unknown): AiResult | null => {
  const v = typeof r === "string" ? r.trim().toLowerCase() : "";
  return v === "green" || v === "amber" || v === "red" ? v : null;
};

/** Validate Gemini's answer. Unknown line ids, bad results and empty reasons are dropped; it never throws on odd content. */
export function parseChecks(raw: unknown, validLineIds: number[]): AiLineCheck[] {
  const arr = (raw as { lines?: unknown } | null)?.lines;
  if (!Array.isArray(arr)) throw new GeminiError("Gemini's answer did not list the claim lines.");
  const valid = new Set(validLineIds);
  const seen = new Set<number>();
  const out: AiLineCheck[] = [];
  for (const item of arr) {
    const o = item as { lineId?: unknown; policyFit?: Record<string, unknown>; jobFit?: Record<string, unknown> } | null;
    const id = typeof o?.lineId === "number" ? o.lineId : Number(o?.lineId);
    if (!o || !valid.has(id) || seen.has(id)) continue;
    seen.add(id);
    const pr = result(o.policyFit?.result);
    const pReason = oneSentence(o.policyFit?.reason);
    const jr = result(o.jobFit?.result);
    const jReason = oneSentence(o.jobFit?.reason);
    out.push({
      lineId: id,
      policyFit: pr && pReason ? { result: pr, reason: pReason, clause: oneSentence(o.policyFit?.clause)?.slice(0, 80) ?? null } : null,
      jobFit: jr && jReason ? { result: jr, reason: jReason } : null,
    });
  }
  return out;
}

export function parseChecksResponse(body: unknown, validLineIds: number[]): AiLineCheck[] {
  return parseChecks(parseJsonAnswer(body), validLineIds);
}

/**
 * The parts of a long policy text that matter for these categories: paragraphs mentioning a keyword,
 * plus the paragraphs that open a general section, up to `maxChars`. Short texts are returned whole.
 */
export function relevantSections(text: string, keywords: string[], maxChars = MAX_DOC_CHARS): string {
  const t = text.replace(/\r/g, "").trim();
  if (t.length <= maxChars) return t;
  const paras = t.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const words = keywords.map((k) => k.toLowerCase()).filter((k) => k.length > 2);
  const score = (p: string) => {
    const l = p.toLowerCase();
    return words.reduce((a, w) => a + (l.includes(w) ? 1 : 0), 0) + (/general|principle|scope|purpose|business purpose|approval/i.test(p.slice(0, 80)) ? 0.5 : 0);
  };
  const ranked = paras.map((p, i) => ({ p, i, s: score(p) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.i - b.i);
  const picked: typeof ranked = [];
  let used = 0;
  for (const x of ranked) {
    if (used + x.p.length + 2 > maxChars) continue;
    picked.push(x);
    used += x.p.length + 2;
  }
  return picked.sort((a, b) => a.i - b.i).map((x) => x.p).join("\n\n") || t.slice(0, maxChars);
}
