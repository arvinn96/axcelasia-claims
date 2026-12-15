/** Where a public holiday applies. "National" counts everywhere; the rest are states and federal territories. */
export const HOLIDAY_SCOPES = [
  "National", "Selangor", "Kuala Lumpur", "Putrajaya", "Labuan", "Johor", "Kedah", "Kelantan", "Melaka", "Negeri Sembilan",
  "Pahang", "Perak", "Perlis", "Penang", "Sabah", "Sarawak", "Terengganu",
] as const;

export type HolidayRow = { date: string; name: string; scope: string };

/** Entries from `list` that are not already in `existing` (same date, name and scope, case-insensitive). Pure. */
export function newHolidays(existing: HolidayRow[], list: HolidayRow[]): HolidayRow[] {
  const key = (h: HolidayRow) => `${h.date}|${h.name.trim().toLowerCase()}|${h.scope.trim().toLowerCase()}`;
  const seen = new Set(existing.map(key));
  const out: HolidayRow[] = [];
  for (const h of list) {
    if (seen.has(key(h))) continue;
    seen.add(key(h));
    out.push(h);
  }
  return out;
}
