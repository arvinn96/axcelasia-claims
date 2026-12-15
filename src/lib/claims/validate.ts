/** Pure input checks shared by every place that accepts claim data. No database access. */

export const LIMITS = {
  amountMax: 1_000_000,
  fxMax: 10_000,
  kmMax: 5_000,
  daysMax: 366,
  descriptionMax: 1_000,
  titleMax: 200,
  advanceMax: 100_000,
  reasonMax: 1_000,
  staffSiteKmMax: 1_000,
} as const;

/** True only for a real calendar date written "YYYY-MM-DD" (rejects 2026-11-31 and 2026-13-45). */
export function isRealDate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  if (y < 1900 || y > 2200) return false;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** A positive whole number, or null. */
export function parseId(v: unknown): number | null {
  if (typeof v === "number") return Number.isInteger(v) && v > 0 ? v : null;
  if (typeof v !== "string" || !/^\d{1,9}$/.test(v.trim())) return null;
  const n = Number(v.trim());
  return n > 0 ? n : null;
}

/** The same calendar day one year earlier. */
export function oneYearBefore(d: string): string {
  const t = new Date(d + "T00:00:00Z");
  t.setUTCFullYear(t.getUTCFullYear() - 1);
  return t.toISOString().slice(0, 10);
}

/** Problem with an expense date, or null. Benefit claims must also be no older than one year. */
export function expenseDateProblem(date: string, todayStr: string, isBenefit: boolean): string | null {
  if (!isRealDate(date)) return "Enter a real date for the expense.";
  if (date > todayStr) return "The expense date cannot be in the future.";
  if (isBenefit && date < oneYearBefore(todayStr)) return "Staff benefit claims cannot be older than one year.";
  return null;
}
