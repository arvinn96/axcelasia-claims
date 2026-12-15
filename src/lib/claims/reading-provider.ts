import type { DB } from "@/db";
import { geminiReady } from "@/lib/google/gemini";
import { documentAiConfigured } from "@/lib/google/documentai-config";

/** Which service reads uploaded documents: Gemini when its key is set, else Google Document AI, else nobody. */
export async function readingProvider(db: DB): Promise<"gemini" | "google_docai" | null> {
  if (await geminiReady(db)) return "gemini";
  if (documentAiConfigured()) return "google_docai";
  return null;
}
