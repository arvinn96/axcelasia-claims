"use server";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { clients, jobCodes } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { SETTING_DEFAULTS, OVERRIDABLE_SETTINGS, setSetting, type SettingKey } from "@/lib/settings";
import { done, fail, optStr, parseForm, reqDate, reqNum } from "@/lib/admin/common";

const BACK = "/admin/settings";
const OVERRIDABLE: string[] = OVERRIDABLE_SETTINGS;

const schema = z.object({
  key: z.string().refine((k) => k in SETTING_DEFAULTS, "Unknown setting"),
  value: reqNum("Value").pipe(z.number().min(0, "Value cannot be negative")),
  effectiveFrom: reqDate("Effective-from date"),
  reason: optStr,
  scope: optStr, // "client:3" | "job:5" | empty for firm
});

export async function changeSetting(fd: FormData) {
  const admin = await requireAdmin();
  const v = parseForm(schema, fd, BACK);
  const key = v.key as SettingKey;
  const db = await getDb();
  if (!v.reason) fail(BACK, "Please give a reason for the change.");
  let level: "firm" | "client" | "job" = "firm";
  let scopeId: number | null = null;
  if (v.scope) {
    if (!OVERRIDABLE.includes(key)) fail(BACK, "This setting can only be set for the whole firm.");
    const m = /^(client|job):(\d+)$/.exec(v.scope);
    if (!m) fail(BACK, "Choose a client or job code.");
    level = m[1] as "client" | "job";
    scopeId = Number(m[2]);
    const rows = level === "client" ? await db.select().from(clients).where(eq(clients.id, scopeId)) : await db.select().from(jobCodes).where(eq(jobCodes.id, scopeId));
    if (!rows.length) fail(BACK, "Client or job code not found.");
  }
  if (key === "default_buffer_days" && !Number.isInteger(v.value)) fail(BACK, "Buffer days must be a whole number.");
  await setSetting(db, admin.id, key, v.value, { level, scopeId, effectiveFrom: v.effectiveFrom, reason: v.reason });
  revalidatePath(BACK);
  done(BACK, "Setting saved.");
}
