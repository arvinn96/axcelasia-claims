import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import type { DB } from "@/db";
import { integrationSecrets } from "@/db/schema";
import { serverSecret } from "./server-secret";
import { audit } from "./audit";

/**
 * Integration settings (API keys etc.). An environment variable always wins; otherwise the value an
 * administrator entered on Admin → Integrations, stored encrypted (AES-256-GCM, key derived from the server secret).
 */
export const INTEGRATION_KEYS = {
  GEMINI_API_KEY: { label: "Gemini API key", secret: true },
  GEMINI_MODEL: { label: "Gemini model", secret: false },
  GOOGLE_MAPS_API_KEY: { label: "Google Maps API key", secret: true },
  ENTRA_ADMIN_GROUP_ID: { label: "Microsoft group for administrators (object id)", secret: false },
  ENTRA_FINANCE_GROUP_ID: { label: "Microsoft group for finance (object id)", secret: false },
} as const;
export type IntegrationKey = keyof typeof INTEGRATION_KEYS;

export const DEFAULTS: Partial<Record<IntegrationKey, string>> = { GEMINI_MODEL: "gemini-3.6-flash" };

const keyBytes = () => crypto.createHash("sha256").update("integrations:" + serverSecret()).digest();

export function encryptValue(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", keyBytes(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64url")).join(".");
}

export function decryptValue(token: string): string {
  const [iv, tag, enc] = token.split(".").map((p) => Buffer.from(p, "base64url"));
  const d = crypto.createDecipheriv("aes-256-gcm", keyBytes(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}

const cache = new Map<string, { v: string | null; at: number }>();

/** Value for an integration setting, or null when not set. Cached for 30 seconds. */
export async function getIntegration(db: DB, key: IntegrationKey): Promise<string | null> {
  const override = process.env[key]?.trim();
  if (override) return override;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.v;
  const [row] = await db.select().from(integrationSecrets).where(eq(integrationSecrets.key, key));
  let v: string | null = null;
  if (row) {
    try {
      v = decryptValue(row.ciphertext);
    } catch {
      v = null; // server secret changed: the value must be entered again
    }
  }
  v ??= DEFAULTS[key] ?? null;
  cache.set(key, { v, at: Date.now() });
  return v;
}

/** Where a value comes from, for the Integrations screen (never returns the value itself). */
export async function integrationStatus(db: DB, key: IntegrationKey): Promise<{ source: "environment" | "saved" | "default" | "none"; hint: string | null; readable: boolean }> {
  const override = process.env[key]?.trim();
  if (override) return { source: "environment", hint: INTEGRATION_KEYS[key].secret ? override.slice(-4) : null, readable: true };
  const [row] = await db.select().from(integrationSecrets).where(eq(integrationSecrets.key, key));
  if (row) {
    try {
      return { source: "saved", hint: row.hint, readable: !!decryptValue(row.ciphertext).trim() };
    } catch {
      return { source: "saved", hint: row.hint, readable: false };
    }
  }
  return DEFAULTS[key]
    ? { source: "default", hint: DEFAULTS[key]!, readable: true }
    : { source: "none", hint: null, readable: false };
}

export async function saveIntegration(db: DB, actorId: number, key: IntegrationKey, value: string | null) {
  await db.transaction(async (tx) => {
    await tx.delete(integrationSecrets).where(eq(integrationSecrets.key, key));
    if (value) {
      await tx.insert(integrationSecrets).values({ key, ciphertext: encryptValue(value), hint: INTEGRATION_KEYS[key].secret ? value.slice(-4) : value.slice(0, 16), updatedById: actorId });
    }
    await audit(tx as unknown as DB, actorId, "integration", null, value ? "set" : "clear", undefined, { key });
  });
  cache.delete(key);
}
