import type { DB } from "@/db";
import { getIntegration } from "@/lib/integrations";
import {
  buildPrompt,
  explainHttpError,
  GeminiError,
  parseGeminiResponse,
  parseJsonAnswer,
  RESPONSE_JSON_SCHEMA,
  type ExtractContext,
  type GeminiExtraction,
} from "./gemini-parse";

export type { ExtractContext, GeminiExtraction, StatementEntry, DocumentType } from "./gemini-parse";
export { GeminiError } from "./gemini-parse";

/**
 * Google Gemini (API key from Google AI Studio). Reads receipts and statements as JSON.
 * The key is read from Admin → Integrations (or the GEMINI_API_KEY environment variable) and never logged.
 */
const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";
const TIMEOUT_MS = 30_000;
/** Inline upload limit is about 20 MB for the whole request; base64 adds a third. */
export const MAX_READABLE_BYTES = 14 * 1024 * 1024;

export async function geminiReady(db: DB): Promise<boolean> {
  return !!(await getIntegration(db, "GEMINI_API_KEY"));
}

type Part = { inline_data: { mime_type: string; data: string } } | { text: string };

async function callOnce(key: string, model: string, body: unknown): Promise<{ status: number; json: unknown }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      /* not JSON */
    }
    return { status: res.status, json };
  } catch (e) {
    const timedOut = e instanceof Error && e.name === "AbortError";
    throw new GeminiError(timedOut ? "Google did not answer within 30 seconds." : "Could not reach Google (network error). Check the server's internet connection.");
  } finally {
    clearTimeout(timer);
  }
}

const errorMessage = (json: unknown): string | undefined => (json as { error?: { message?: string } } | null)?.error?.message;

/** One generateContent call with a retry on 429 / 5xx. Returns the parsed response body. */
async function generate(db: DB, parts: Part[], opts: { json: boolean; schema?: boolean }): Promise<unknown> {
  const key = await getIntegration(db, "GEMINI_API_KEY");
  if (!key) throw new GeminiError("Gemini is not set up. An administrator can add the API key on Admin → Integrations.");
  const model = (await getIntegration(db, "GEMINI_MODEL")) || "gemini-3.6-flash";
  const make = (withSchema: boolean) => ({
    contents: [{ parts }],
    generationConfig: opts.json ? { responseMimeType: "application/json", ...(withSchema && opts.schema ? { responseJsonSchema: RESPONSE_JSON_SCHEMA } : {}), temperature: 0 } : { temperature: 0 },
  });
  const run = async (withSchema: boolean) => {
    let r = await callOnce(key, model, make(withSchema));
    if (r.status === 429 || r.status >= 500) {
      await new Promise((ok) => setTimeout(ok, 1500));
      r = await callOnce(key, model, make(withSchema));
    }
    return r;
  };
  let r = await run(true);
  // If Google does not accept the schema field, ask again without it (the prompt describes the shape and we validate anyway).
  if (opts.json && opts.schema && r.status === 400 && /responseJsonSchema|response_json_schema|Unknown name|schema/i.test(errorMessage(r.json) ?? "")) {
    r = await run(false);
  }
  if (r.status < 200 || r.status >= 300) throw new GeminiError(explainHttpError(r.status, errorMessage(r.json)?.split(key).join("…")));
  return r.json;
}

/** Read one receipt, invoice or statement. Throws GeminiError with a plain-words message. */
export async function extractDocument(db: DB, file: Buffer, mime: string, context: ExtractContext): Promise<GeminiExtraction> {
  if (file.length > MAX_READABLE_BYTES) throw new GeminiError("This file is too large to read automatically.");
  const body = await generate(
    db,
    [{ inline_data: { mime_type: mime, data: file.toString("base64") } }, { text: buildPrompt(context) }],
    { json: true, schema: true },
  );
  return parseGeminiResponse(body, context);
}

/** Ask Gemini a question (text, plus an optional PDF) and get its JSON answer back. Throws GeminiError. */
export async function askGeminiJson(db: DB, text: string, pdf?: Buffer): Promise<unknown> {
  const parts: Part[] = [];
  if (pdf && pdf.length <= MAX_READABLE_BYTES) parts.push({ inline_data: { mime_type: "application/pdf", data: pdf.toString("base64") } });
  parts.push({ text });
  return generate(db, parts, { json: true });
}

/** For the Test button on the Integrations page. */
export async function testGemini(db: DB): Promise<{ ok: true; model: string } | { ok: false; error: string }> {
  try {
    const model = (await getIntegration(db, "GEMINI_MODEL")) || "gemini-3.6-flash";
    const body = await generate(db, [{ text: 'Reply with the JSON {"ok": true} and nothing else.' }], { json: true });
    const answer = parseJsonAnswer(body) as { ok?: unknown } | null;
    if (answer?.ok !== true) throw new GeminiError("The model responded but did not return the expected JSON. Check the selected model.");
    return { ok: true, model };
  } catch (e) {
    return { ok: false, error: e instanceof GeminiError ? e.message : "Something went wrong while contacting Google." };
  }
}
