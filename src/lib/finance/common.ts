import { eq } from "drizzle-orm";
import type { DB } from "@/db";
import { clients, jobCodes, streams, users, type JobCode, type User } from "@/db/schema";
import { canSeeJob } from "@/lib/jobcodes";

/** Run work in a database transaction while keeping the DB type the shared libraries expect. */
export async function inTx<T>(db: DB, fn: (tx: DB) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => fn(tx as unknown as DB));
}

/** Thrown inside actions for a message the person should see. */
export class UserError extends Error {}

export const CONFLICT_MESSAGE = "This was changed by someone else; refresh and try again.";

/** True only for a real calendar date written as YYYY-MM-DD (rejects 2026-02-30 and the like). */
export function isRealDate(s: string | null | undefined): boolean {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  if (y < 1900 || y > 2200) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Positive whole number from form input, or null. */
export function parseId(v: unknown): number | null {
  const n = typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v.trim()) : typeof v === "number" ? v : NaN;
  return Number.isSafeInteger(n) && n > 0 && n <= 2147483647 ? n : null;
}

export const MAX_AMOUNT = 100_000_000;

export function errorUrl(path: string, e: unknown): string {
  const msg = e instanceof UserError ? e.message : null;
  if (!msg) throw e;
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}error=${encodeURIComponent(msg)}`;
}

export type JobDisplay = { code: string; name: string; client: string; stream: string; confidentialHidden: boolean };

/** Job code label that respects confidential code names. */
export async function jobDisplay(db: DB, user: User, jobCodeId: number | null): Promise<JobDisplay | null> {
  if (!jobCodeId) return null;
  const [row] = await db
    .select({ job: jobCodes, client: clients.name, stream: streams.name })
    .from(jobCodes)
    .innerJoin(streams, eq(streams.id, jobCodes.streamId))
    .innerJoin(clients, eq(clients.id, streams.clientId))
    .where(eq(jobCodes.id, jobCodeId));
  if (!row) return null;
  return displayFor(db, user, row.job, row.client, row.stream);
}

export async function displayFor(db: DB, user: User, job: JobCode, client: string, stream: string): Promise<JobDisplay> {
  const visible = await canSeeJob(db, user, job);
  if (visible) return { code: job.code, name: job.name, client, stream, confidentialHidden: false };
  const alias = job.codeName ?? "Confidential project";
  return { code: job.code, name: alias, client: alias, stream: "", confidentialHidden: true };
}

export async function userNames(db: DB): Promise<Map<number, string>> {
  const rows = await db.select({ id: users.id, name: users.name }).from(users);
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Read a trimmed string from a form. */
export function str(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
}

export function timeStamp(d: Date | null | undefined): string {
  return d ? new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 10) : "";
}

export const DIFFERENCE_REASONS = ["Client cap", "Goodwill", "Timing", "Written off", "Other"] as const;
