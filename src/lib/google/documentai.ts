import "server-only";
import { GoogleAuth } from "google-auth-library";

/**
 * Google Cloud Document AI. Receipts go to the pre-trained Expense Parser.
 *
 * Settings (environment variables):
 *   GOOGLE_CLOUD_PROJECT          project id
 *   DOCAI_LOCATION                "us" (default) or "eu"; single regions such as asia-southeast1 need Google's approval
 *   DOCAI_EXPENSE_PROCESSOR_ID    id of the Expense Parser processor created in the Google Cloud console
 *   GOOGLE_SERVICE_ACCOUNT_JSON   the service account key as one line of JSON (Railway), or
 *   GOOGLE_APPLICATION_CREDENTIALS path to the key file (local)
 */
export { documentAiConfigured } from "./documentai-config";

let auth: GoogleAuth | null = null;
function getAuth() {
  auth ??= new GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/cloud-platform"],
    ...(process.env.GOOGLE_SERVICE_ACCOUNT_JSON ? { credentials: JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON) } : {}),
  });
  return auth;
}

export type DocAiEntity = {
  type?: string;
  mentionText?: string;
  confidence?: number;
  normalizedValue?: {
    text?: string;
    moneyValue?: { currencyCode?: string; units?: string | number; nanos?: number };
    dateValue?: { year?: number; month?: number; day?: number };
  };
  properties?: DocAiEntity[];
};

/** Send one file to the Expense Parser and return its entities. */
export async function processExpense(content: Buffer, mimeType: string): Promise<DocAiEntity[]> {
  const project = process.env.GOOGLE_CLOUD_PROJECT!;
  const location = process.env.DOCAI_LOCATION || "us";
  const processor = process.env.DOCAI_EXPENSE_PROCESSOR_ID!;
  const url = `https://${location}-documentai.googleapis.com/v1/projects/${project}/locations/${location}/processors/${processor}:process`;
  const client = await getAuth().getClient();
  const res = await client.request<{ document?: { entities?: DocAiEntity[] } }>({
    url,
    method: "POST",
    data: { rawDocument: { content: content.toString("base64"), mimeType } },
    timeout: 30000,
  });
  return res.data.document?.entities ?? [];
}
