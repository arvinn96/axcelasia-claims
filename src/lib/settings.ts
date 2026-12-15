import { and, eq, lte, desc, or, isNull } from "drizzle-orm";
import type { DB } from "@/db";
import { settings, jobCodes, streams } from "@/db/schema";
import { today } from "./dates";
import { audit } from "./audit";

/** Every configurable value with its built-in default. Admin/finance change them on the Settings screen. */
export const SETTING_DEFAULTS = {
  default_buffer_days: 30,
  disbursement_percent: 4, // % of engagement fee billable as expenses (percent_fee basis)
  second_signoff_threshold: 2000, // RM per claim, needs engagement lead
  mileage_tolerance_percent: 10,
  mileage_tolerance_km: 5,
  mileage_red_percent: 25,
  cost_warning_percent: 80, // warn lead when cost reaches this % of billable under % basis
  upload_retention_days: 30,
  approver_reminder_days: 3,
  close_reminder_days: 7,
  payable_gl_code: 2150, // GL account credited with the batch total in the journal export
  daily_km_limit: 600, // more km than this in one day is flagged for awareness
  toll_per_km_limit: 0.5, // tolls/parking above RM x per km driven that day are flagged
  round_amount_from: 100, // round amounts (steps of RM 50) from this value are flagged on receipt categories
} as const;

export type SettingKey = keyof typeof SETTING_DEFAULTS;

export const SETTING_LABELS: Record<SettingKey, string> = {
  default_buffer_days: "Buffer after project end (days)",
  disbursement_percent: "Disbursement percentage of engagement fee (%)",
  second_signoff_threshold: "Second sign-off threshold (RM per claim)",
  mileage_tolerance_percent: "Mileage tolerance, green (%)",
  mileage_tolerance_km: "Mileage tolerance, green (km)",
  mileage_red_percent: "Mileage red flag above (%)",
  cost_warning_percent: "Cost warning under % basis (%)",
  upload_retention_days: "Unused upload retention (days)",
  approver_reminder_days: "Approver reminder after (working days)",
  close_reminder_days: "Job code closing reminder (days before)",
  payable_gl_code: "GL account credited in the journal export (staff claims payable)",
  daily_km_limit: "Daily distance flagged above (km)",
  toll_per_km_limit: "Tolls and parking flagged above (RM per km driven that day)",
  round_amount_from: "Round amounts flagged from (RM)",
};

/** Settings that can differ per client or job code (the others are firm-wide by nature). */
export const OVERRIDABLE_SETTINGS: SettingKey[] = [
  "default_buffer_days",
  "disbursement_percent",
  "second_signoff_threshold",
  "mileage_tolerance_percent",
  "mileage_tolerance_km",
  "mileage_red_percent",
  "cost_warning_percent",
  "approver_reminder_days",
  "close_reminder_days",
  "daily_km_limit",
  "toll_per_km_limit",
  "round_amount_from",
];

/**
 * Resolve a setting: job code value, else client value, else firm value, else built-in default.
 * Only values with effective_from <= onDate count, latest first.
 */
export async function getSetting(
  db: DB,
  key: SettingKey,
  opts: { onDate?: string; clientId?: number | null; jobCodeId?: number | null } = {},
): Promise<number> {
  const onDate = opts.onDate ?? today();
  let clientId = opts.clientId;
  if (!clientId && opts.jobCodeId) {
    // Find the client through the job's stream so client-level values apply wherever a job is known.
    const [r] = await db
      .select({ clientId: streams.clientId })
      .from(jobCodes)
      .innerJoin(streams, eq(streams.id, jobCodes.streamId))
      .where(eq(jobCodes.id, opts.jobCodeId))
      .limit(1);
    clientId = r?.clientId ?? null;
  }
  const scopes: Array<{ level: "job" | "client" | "firm"; id: number | null | undefined }> = [
    { level: "job", id: opts.jobCodeId },
    { level: "client", id: clientId },
    { level: "firm", id: null },
  ];
  for (const s of scopes) {
    if (s.level !== "firm" && !s.id) continue;
    const rows = await db
      .select()
      .from(settings)
      .where(
        and(
          eq(settings.key, key),
          eq(settings.level, s.level),
          s.level === "firm" ? or(isNull(settings.scopeId), eq(settings.scopeId, 0)) : eq(settings.scopeId, s.id!),
          lte(settings.effectiveFrom, onDate),
        ),
      )
      .orderBy(desc(settings.effectiveFrom), desc(settings.id))
      .limit(1);
    if (rows[0]) return Number(rows[0].value);
  }
  return SETTING_DEFAULTS[key];
}

export async function setSetting(
  db: DB,
  actorId: number,
  key: SettingKey,
  value: number,
  opts: { level?: "firm" | "client" | "job"; scopeId?: number | null; effectiveFrom?: string; reason?: string } = {},
) {
  const row = {
    key,
    value,
    level: opts.level ?? "firm",
    scopeId: opts.scopeId ?? null,
    effectiveFrom: opts.effectiveFrom ?? today(),
    changedById: actorId,
    reason: opts.reason ?? null,
  };
  await db.insert(settings).values(row);
  await audit(db, actorId, "setting", null, "set", undefined, row);
}
