/** Small display helpers for the approval and finance screens (no business rules here). */
import { daysBetween } from "@/lib/dates";
import { timeStamp } from "./common";

/** Whole days from a timestamp (Malaysia date) to a "YYYY-MM-DD" day; 0 when unknown or in the future. */
export function daysSince(d: Date | string | null | undefined, onDate: string): number {
  if (!d) return 0;
  const day = typeof d === "string" ? d.slice(0, 10) : timeStamp(d);
  return Math.max(0, daysBetween(day, onDate));
}

/** "Today", "1 day", "12 days". */
export function daysLabel(days: number): string {
  if (days <= 0) return "Today";
  return `${days} day${days === 1 ? "" : "s"}`;
}

/** "12.5%" or "–". */
export function pctLabel(n: number | null | undefined, dp = 1): string {
  return n === null || n === undefined || !Number.isFinite(n) ? "–" : `${n.toFixed(dp)}%`;
}

/** Plural helper: plural(3, "line") -> "3 lines". */
export function plural(n: number, word: string, many = `${word}s`): string {
  return `${n} ${n === 1 ? word : many}`;
}

/** Initials for an avatar. */
export function initials(name: string | null | undefined): string {
  return (name ?? "?")
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p[0]!.toUpperCase())
    .slice(0, 2)
    .join("");
}

/** File looks like an image the browser can show as a thumbnail. */
export function isImage(mime: string | null | undefined): boolean {
  return mime === "image/jpeg" || mime === "image/png" || mime === "image/webp";
}
