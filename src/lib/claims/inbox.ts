/** Pure helpers for the upload inbox: which claims a document can go to, and toll de-duplication. */
import type { StatementEntry } from "@/lib/google/gemini-parse";

export type ClaimTarget = { value: string; label: string; group: "existing" | "new"; /** fits the kind of document (project or benefit) */ fits: boolean };

export type TargetInput = {
  /** What the document looks like. null = unknown. */
  kind: "project" | "benefit" | null;
  suggestedJobCode: string | null;
  /** The user's draft and returned claims they may edit. */
  claims: Array<{ id: number; claimNo: string; title: string | null; jobCodeId: number | null; jobCode: string | null }>;
  /** The user's open job codes (a new project claim can be started for any of them). */
  openJobs: Array<{ id: number; code: string; name: string }>;
};

/**
 * The choices for "Add to a claim". Never empty: a new staff-benefit claim can always be started.
 * Order: existing claims that fit (matching job code first), other existing claims, then new claims (fitting kind first).
 */
export function claimTargets(i: TargetInput): ClaimTarget[] {
  const kind = i.kind ?? (i.suggestedJobCode || i.openJobs.length ? "project" : "benefit");
  const fits = (c: TargetInput["claims"][number]) => (kind === "project") === (c.jobCodeId !== null);
  const label = (c: TargetInput["claims"][number]) => `${c.claimNo} · ${c.jobCode ?? "Staff benefit"}${c.title ? ` · ${c.title}` : ""}`;
  const rank = (c: TargetInput["claims"][number]) => (!fits(c) ? 2 : i.suggestedJobCode && c.jobCode === i.suggestedJobCode ? 0 : 1);
  const existing: ClaimTarget[] = [...i.claims]
    .sort((a, b) => rank(a) - rank(b) || b.id - a.id)
    .map((c) => ({ value: `claim:${c.id}`, label: label(c), group: "existing" as const, fits: fits(c) }));

  const jobs = [...i.openJobs].sort((a, b) => Number(b.code === i.suggestedJobCode) - Number(a.code === i.suggestedJobCode));
  const newProject: ClaimTarget[] = jobs.map((j) => ({ value: `new:project:${j.id}`, label: `New claim for ${j.code} · ${j.name}`, group: "new" as const, fits: kind === "project" }));
  const newBenefit: ClaimTarget = { value: "new:benefit", label: "New staff-benefit claim", group: "new", fits: kind === "benefit" };
  return [...existing, ...(kind === "project" ? [...newProject, newBenefit] : [newBenefit, ...newProject])];
}

/** The choice to preselect: the first one that fits the document (there is always at least one in the list). */
export const defaultTarget = (t: ClaimTarget[]) => (t.find((x) => x.fits) ?? t[0]).value;

export type ParsedTarget = { type: "claim"; claimId: number } | { type: "new-project"; jobCodeId: number } | { type: "new-benefit" } | null;

export function parseTarget(v: string): ParsedTarget {
  let m = /^claim:(\d{1,9})$/.exec(v);
  if (m) return { type: "claim", claimId: Number(m[1]) };
  m = /^new:project:(\d{1,9})$/.exec(v);
  if (m) return { type: "new-project", jobCodeId: Number(m[1]) };
  return v === "new:benefit" ? { type: "new-benefit" } : null;
}

/**
 * Toll/parking entries that are not already claimed. An existing line (same date and amount) cancels out
 * one matching entry only, so two identical tolls on a day with one claimed line still add one.
 */
export function dedupeEntries(entries: StatementEntry[], existing: Array<{ date: string; amount: number }>): { add: StatementEntry[]; skipped: StatementEntry[] } {
  const key = (date: string, amount: number) => `${date}|${Math.round(amount * 100)}`;
  const pool = new Map<string, number>();
  for (const e of existing) pool.set(key(e.date, e.amount), (pool.get(key(e.date, e.amount)) ?? 0) + 1);
  const add: StatementEntry[] = [];
  const skipped: StatementEntry[] = [];
  for (const e of entries) {
    const k = key(e.date, e.amount);
    const n = pool.get(k) ?? 0;
    if (n > 0) {
      pool.set(k, n - 1);
      skipped.push(e);
    } else add.push(e);
  }
  return { add, skipped };
}

/** The toll/parking lines worth adding from a statement. */
export const tollEntries = (entries: StatementEntry[] | undefined) => (entries ?? []).filter((e) => e.kind === "toll" || e.kind === "parking");

/** Does the document look like a project expense or a staff benefit? Used only to order the choices. */
export function kindFor(categoryKind: "project" | "benefit" | null | undefined, suggestedJobCode: string | null): "project" | "benefit" | null {
  return categoryKind ?? (suggestedJobCode ? "project" : null);
}

export type PlannedToll = { lineId: number; date: string; amount: number };
export type PlannedTollMatch = { lineId: number; date: string; plannedAmount: number; amount: number; entries: StatementEntry[] };

/**
 * Match a statement's toll charges to planned toll lines (made by the site-visit plan) with the same date.
 * One planned line on a day takes all of that day's toll charges (the plan's figure is a return total).
 * With several planned lines on a day (several sites), each takes the closest remaining charge, one to one.
 * Parking is never matched. Returns the matches and the entries left over.
 */
export function matchPlannedTolls(entries: StatementEntry[], planned: PlannedToll[]): { matches: PlannedTollMatch[]; rest: StatementEntry[] } {
  const used = new Set<StatementEntry>();
  const matches: PlannedTollMatch[] = [];
  const dates = [...new Set(planned.map((p) => p.date))].sort();
  for (const date of dates) {
    const lines = planned.filter((p) => p.date === date);
    const tolls = entries.filter((e) => e.kind === "toll" && e.date === date && !used.has(e));
    if (!tolls.length) continue;
    if (lines.length === 1) {
      tolls.forEach((e) => used.add(e));
      matches.push({ lineId: lines[0].lineId, date, plannedAmount: lines[0].amount, amount: Math.round(tolls.reduce((a, e) => a + e.amount, 0) * 100) / 100, entries: tolls });
      continue;
    }
    for (const l of lines) {
      const left = tolls.filter((e) => !used.has(e));
      if (!left.length) break;
      const best = left.reduce((a, b) => (Math.abs(b.amount - l.amount) < Math.abs(a.amount - l.amount) ? b : a));
      used.add(best);
      matches.push({ lineId: l.lineId, date, plannedAmount: l.amount, amount: best.amount, entries: [best] });
    }
  }
  return { matches, rest: entries.filter((e) => !used.has(e)) };
}
