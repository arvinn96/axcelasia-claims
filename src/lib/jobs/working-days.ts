import { addDays, isWeekend } from "@/lib/dates";

/** Working days strictly after `from` up to and including `to` (weekends and the given holidays excluded). Pure. */
export function workingDaysBetween(from: string, to: string, holidays: Set<string> = new Set()): number {
  let n = 0;
  for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) if (!isWeekend(d) && !holidays.has(d)) n++;
  return n;
}
