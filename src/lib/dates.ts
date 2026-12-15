/** Calendar dates are "YYYY-MM-DD" strings. The firm works in Malaysia time. */
const TZ = "Asia/Kuala_Lumpur";

export function today(): string {
  // Allows a fixed date for demos/tests: CLAIMS_TODAY=2026-12-10
  if (process.env.CLAIMS_TODAY) return process.env.CLAIMS_TODAY;
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export function addDays(d: string, days: number): string {
  const t = new Date(d + "T00:00:00Z");
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "4 Jan 2027" */
export function fmtDate(d: string | Date | null | undefined): string {
  if (!d) return "–";
  const s = typeof d === "string" ? d.slice(0, 10) : new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 10);
  const [y, m, dd] = s.split("-");
  return `${Number(dd)} ${MONTHS.at(Number(m) - 1)} ${y}`;
}

export function weekday(d: string): number {
  return new Date(d + "T00:00:00Z").getUTCDay(); // 0 = Sunday
}

export function isWeekend(d: string): boolean {
  const w = weekday(d);
  return w === 0 || w === 6;
}

/**
 * "Now" for timestamps that people see next to pinned dates. When CLAIMS_TODAY is set (demo mode) the
 * date part is that day and the time of day is the real current time (Malaysia time); otherwise it is simply new Date().
 */
export function nowTimestamp(): Date {
  const pinned = process.env.CLAIMS_TODAY;
  const real = new Date();
  if (!pinned || !/^\d{4}-\d{2}-\d{2}$/.test(pinned)) return real;
  const myt = new Date(real.getTime() + 8 * 3600e3);
  const sinceMidnight = myt.getUTCHours() * 3600e3 + myt.getUTCMinutes() * 60e3 + myt.getUTCSeconds() * 1e3 + myt.getUTCMilliseconds();
  const midnightMyt = Date.parse(pinned + "T00:00:00Z") - 8 * 3600e3;
  return new Date(midnightMyt + sinceMidnight);
}
