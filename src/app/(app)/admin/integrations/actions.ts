"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { INTEGRATION_KEYS, saveIntegration, type IntegrationKey } from "@/lib/integrations";
import { testMaps } from "@/lib/google/maps";
import { testGemini } from "@/lib/google/gemini";
import { audit } from "@/lib/audit";
import { runDueJobs } from "@/lib/jobs/scheduler";

const BACK = "/admin/integrations";
function go(kind: "ok" | "error", msg: string): never {
  redirect(`${BACK}?${kind}=${encodeURIComponent(msg)}`);
}

const FIELD: Record<IntegrationKey, { re: RegExp; bad: string }> = {
  GEMINI_API_KEY: { re: /^[A-Za-z0-9._\-]{20,200}$/, bad: "That does not look like a Google API key (letters, numbers, dots, dashes; at least 20 characters). Copy it again from Google AI Studio." },
  GEMINI_MODEL: { re: /^[A-Za-z0-9._\-]{3,80}$/, bad: "The model name can only contain letters, numbers, dots and dashes, e.g. gemini-3.6-flash." },
  GOOGLE_MAPS_API_KEY: { re: /^[A-Za-z0-9._\-]{20,200}$/, bad: "That does not look like a Google API key. Copy it again from the Google Cloud console." },
  ENTRA_ADMIN_GROUP_ID: { re: /^[0-9a-fA-F-]{36}$/, bad: "A Microsoft group object id looks like 1b2c3d4e-0000-1111-2222-333344445555." },
  ENTRA_FINANCE_GROUP_ID: { re: /^[0-9a-fA-F-]{36}$/, bad: "A Microsoft group object id looks like 1b2c3d4e-0000-1111-2222-333344445555." },
};

export async function saveKey(formData: FormData) {
  const admin = await requireAdmin();
  const db = await getDb();
  const key = String(formData.get("key") ?? "") as IntegrationKey;
  if (!Object.hasOwn(INTEGRATION_KEYS, key)) go("error", "Unknown setting.");
  if (process.env[key]?.trim()) go("error", "A server environment setting takes priority. Update it on the server.");
  const value = String(formData.get("value") ?? "").trim();
  const label = INTEGRATION_KEYS[key].label;
  if (!value) go("error", `Paste the ${label} first, or use Remove.`);
  if (!FIELD[key].re.test(value)) go("error", FIELD[key].bad);
  await saveIntegration(db, admin.id, key, value);
  revalidatePath(BACK);
  go("ok", `${label} saved.`);
}

export async function removeKey(formData: FormData) {
  const admin = await requireAdmin();
  const db = await getDb();
  const key = String(formData.get("key") ?? "") as IntegrationKey;
  if (!Object.hasOwn(INTEGRATION_KEYS, key)) go("error", "Unknown setting.");
  if (process.env[key]?.trim()) go("error", "A server environment setting takes priority. Update it on the server.");
  await saveIntegration(db, admin.id, key, null);
  revalidatePath(BACK);
  go("ok", `${INTEGRATION_KEYS[key].label} removed.`);
}

export async function testGeminiAction() {
  await requireAdmin();
  const db = await getDb();
  const r = await testGemini(db);
  if (r.ok) go("ok", `Gemini answered correctly (model ${r.model}). Receipts uploaded on claims will now be read, and policy rules can be proposed from a document.`);
  go("error", `Gemini test failed: ${r.error}`);
}

export async function testMapsAction() {
  await requireAdmin();
  const result = await testMaps(await getDb());
  if (result.ok) go("ok", "Google Maps returned a driving distance for the sample route.");
  go("error", result.error);
}

export async function runJobsNow() {
  const admin = await requireAdmin();
  const db = await getDb();
  const out = await runDueJobs(db, { force: true });
  await audit(db, admin.id, "daily_jobs", null, "run_now", undefined, out);
  revalidatePath(BACK);
  if (out.length === 0) go("error", "The daily jobs are already running. Try again in a minute.");
  const failed = out.filter((o) => o.result.startsWith("failed")).length;
  go(failed ? "error" : "ok", failed ? `Ran ${out.length} daily jobs; ${failed} failed (see the table below).` : `Ran ${out.length} daily jobs. Results are in the table below.`);
}
