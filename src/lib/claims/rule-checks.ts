/**
 * Pure rule checks for claim lines. No database and no network, so every function is unit-tested.
 * Everything here is for awareness: results are amber flags, never a block.
 */

/** Daily kilometres above which a claimant's day looks implausible. A setting would be better than a constant. */
export const DAILY_KM_LIMIT = 600;
/** A toll/parking total above this many RM per km driven that day, and above TOLL_MIN_FLAG, is flagged. */
export const TOLL_PER_KM_LIMIT = 0.5;
export const TOLL_MIN_FLAG = 20;
/** Round amounts from this value, in steps of 50 (RM 100, 150, 200 ...), are flagged on receipt-based categories. */
export const ROUND_FROM = 100;
export const ROUND_STEP = 50;

export const isRoundAmount = (amount: number, from: number = ROUND_FROM) => amount >= from && Math.abs(amount / ROUND_STEP - Math.round(amount / ROUND_STEP)) < 1e-9;

export type Holiday = { date: string; name: string; scope: string };

/** The public holiday on a date (any scope), or null. A national holiday wins over a state one. */
export function holidayOn(date: string, holidays: Holiday[]): Holiday | null {
  const on = holidays.filter((h) => h.date === date);
  return on.find((h) => /^national$/i.test(h.scope)) ?? on[0] ?? null;
}

/** One trip by one claimant: a mileage line, or a planned site-visit day. */
export type Trip = { date: string; km: number; jobCodeId: number | null; siteId: number | null };

export type DayKm = { date: string; km: number };

/** Total km per day over all of a claimant's trips (every job). */
export function kmByDay(trips: Trip[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of trips) m.set(t.date, (m.get(t.date) ?? 0) + (t.km || 0));
  return m;
}

/** Days (limited to `dates`) where the total km exceeds the limit. */
export function implausibleDays(trips: Trip[], dates: Iterable<string>, limit = DAILY_KM_LIMIT): DayKm[] {
  const by = kmByDay(trips);
  const out: DayKm[] = [];
  for (const d of new Set(dates)) {
    const km = by.get(d) ?? 0;
    if (km > limit) out.push({ date: d, km: Math.round(km * 10) / 10 });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export type TollLine = { lineId: number; date: string; amount: number; jobCodeId: number | null };
export type TollFinding = { lineId: number; kind: "no_trip" | "high_for_km"; message: string };

/**
 * Toll/parking lines against the claimant's trips.
 * - no trip: no mileage line or site visit on the same job that day.
 * - high for km: the day's tolls and parking exceed RM 0.50 per km driven that day (and RM 20).
 * `fmtDate` and `rm` are passed in so this stays free of imports.
 */
export function tollFindings(
  tolls: TollLine[],
  trips: Trip[],
  fmt: { date: (d: string) => string; rm: (n: number) => string },
  limits: { perKm: number; min: number } = { perKm: TOLL_PER_KM_LIMIT, min: TOLL_MIN_FLAG },
): TollFinding[] {
  const out: TollFinding[] = [];
  const kmDay = kmByDay(trips);
  const totalByDay = new Map<string, number>();
  for (const t of tolls) totalByDay.set(t.date, (totalByDay.get(t.date) ?? 0) + t.amount);
  const flagged = new Set<string>();
  for (const t of tolls) {
    const same = trips.some((x) => x.date === t.date && (t.jobCodeId === null || x.jobCodeId === t.jobCodeId));
    if (!same) {
      out.push({ lineId: t.lineId, kind: "no_trip", message: `Toll or parking on ${fmt.date(t.date)} but no mileage or site visit on this job that day.` });
      continue;
    }
    const km = kmDay.get(t.date) ?? 0;
    const total = totalByDay.get(t.date) ?? 0;
    if (km > 0 && total > limits.min && total / km > limits.perKm && !flagged.has(t.date)) {
      flagged.add(t.date);
      out.push({ lineId: t.lineId, kind: "high_for_km", message: `Tolls and parking of ${fmt.rm(total)} on ${fmt.date(t.date)} look high for ${Math.round(km)} km driven that day.` });
    }
  }
  return out;
}

// ---------------------------------------------------------------- toll statements against visits
export type VisitDay = { date: string; siteId: number | null; siteLabel: string | null };
export type TollMatch = { date: string; amount: number; description: string; matched: boolean; label: string };

/** For each statement entry: is there a site visit (or mileage line) on that date on this job? `dateText` formats a date. */
export function matchTollToVisits(entries: Array<{ date: string; amount: number; description: string }>, visits: VisitDay[], dateText: (d: string) => string): TollMatch[] {
  return entries.map((e) => {
    const v = visits.filter((x) => x.date === e.date);
    if (!v.length) return { ...e, matched: false, label: "no visit that day" };
    const sites = [...new Set(v.map((x) => x.siteLabel).filter((s): s is string => !!s))];
    return { ...e, matched: true, label: `matched to visit on ${dateText(e.date)}${sites.length ? ` at ${sites.join(", ")}` : ""}` };
  });
}

// ---------------------------------------------------------------- job fit without AI
const REGIONS: Array<{ name: string; words: string[] }> = [
  { name: "the Klang Valley", words: ["kuala lumpur", "petaling jaya", "shah alam", "subang", "damansara", "cyberjaya", "putrajaya", "klang", "bangsar", "mont kiara", "cheras", "puchong", "sepang", "klia", "selangor", "bukit bintang", "klcc", "ampang", "kepong", "sri petaling", "bandar utama", "ara damansara", "kota damansara", "sunway", "bangi", "kajang"] },
  { name: "Penang", words: ["penang", "george town", "georgetown", "butterworth", "bayan lepas", "bukit mertajam", "pulau pinang"] },
  { name: "Johor", words: ["johor", "johor bahru", "iskandar", "kulai", "pasir gudang", "muar", "batu pahat"] },
  { name: "Perak", words: ["ipoh", "perak", "taiping", "teluk intan"] },
  { name: "Melaka", words: ["melaka", "malacca"] },
  { name: "Negeri Sembilan", words: ["seremban", "negeri sembilan", "nilai", "port dickson"] },
  { name: "Pahang", words: ["kuantan", "pahang", "genting highlands", "cameron highlands"] },
  { name: "Kedah and Perlis", words: ["alor setar", "kedah", "langkawi", "sungai petani", "kulim", "perlis", "kangar"] },
  { name: "Kelantan and Terengganu", words: ["kota bharu", "kelantan", "kuala terengganu", "terengganu", "kemaman"] },
  { name: "Sarawak", words: ["kuching", "sarawak", "miri", "sibu", "bintulu"] },
  { name: "Sabah", words: ["kota kinabalu", "sabah", "sandakan", "tawau", "lahad datu"] },
  { name: "Singapore", words: ["singapore"] },
];

const wordIn = (text: string, w: string) => new RegExp(`(^|[^a-z])${w.replace(/ /g, "\\s+")}([^a-z]|$)`).test(text);

/** Short forms are matched as whole words only ("kl", "pj", "jb"). */
function regionsIn(text: string): Set<string> {
  const t = text.toLowerCase();
  const out = new Set<string>();
  for (const r of REGIONS) if (r.words.some((w) => wordIn(t, w))) out.add(r.name);
  if (/(^|[^a-z])(kl|pj)([^a-z]|$)/.test(t)) out.add("the Klang Valley");
  if (/(^|[^a-z])jb([^a-z]|$)/.test(t)) out.add("Johor");
  return out;
}

/**
 * Is the place named in a line's text far from every place this job works in?
 * `placeTexts` = what staff or the receipt say (description, supplier). `okTexts` = site addresses and the office.
 * Returns the sentence to show, or null when it fits or cannot be judged.
 */
export function placeMismatch(placeTexts: string[], okTexts: string[]): string | null {
  const mentioned = regionsIn(placeTexts.join(" | "));
  if (!mentioned.size) return null;
  const ok = regionsIn(okTexts.join(" | "));
  if (!ok.size) return null;
  if ([...mentioned].some((m) => ok.has(m))) return null;
  const list = (s: Set<string>) => [...s].join(" or ");
  return `This looks like ${list(mentioned)}, but the client's sites for this job are in ${list(ok)}. Please check the place fits the job.`;
}
