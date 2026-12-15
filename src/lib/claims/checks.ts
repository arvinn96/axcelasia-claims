import { and, asc, eq, inArray, isNotNull, ne, notInArray } from "drizzle-orm";
import type { DB } from "@/db";
import {
  attachments,
  checks,
  claimLines,
  claims,
  clientSites,
  expenseCategories,
  jobCodes,
  offices,
  publicHolidays,
  siteVisitDays,
  siteVisitPlans,
  users,
  type Claim,
  type JobCode,
} from "@/db/schema";
import { checkJobWindow, closeDate } from "@/lib/jobcodes";
import { today, fmtDate, isWeekend } from "@/lib/dates";
import { getSetting } from "@/lib/settings";
import { rm } from "@/lib/money";
import { rulesFor } from "./policy";
import { receiptRequired } from "./calc";
import { sameClaimDuplicates } from "./duplicates";
import { siteDisplayLabel } from "./labels";
import { LIMITS } from "./validate";
import { readingProvider } from "./reading-provider";
import { compareReceipt, isComparable, type ReceiptFacts } from "./receipt-reading";
import { holidayOn, implausibleDays, isRoundAmount, placeMismatch, tollFindings, TOLL_MIN_FLAG, type Trip } from "./rule-checks";
import { homeToSiteTolls } from "@/lib/google/maps";

type Result = "green" | "amber" | "red";

/** Malaysia calendar date of an instant. */
export function klDate(d: Date): string {
  return new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 10);
}

/**
 * Job window rule for one expense date. A returned claim that was originally submitted before the
 * close date may be resubmitted even if the job code has closed since.
 */
export function lineWindow(job: JobCode, claim: Pick<Claim, "status" | "submittedAt">, expenseDate: string) {
  let on = today();
  if (claim.status === "returned" && claim.submittedAt) {
    const sub = klDate(claim.submittedAt);
    if (sub <= closeDate(job)) on = sub;
  }
  return checkJobWindow(job, expenseDate, on);
}

/** Delete this claim's rule checks and write fresh ones. */
export async function runChecks(db: DB, claimId: number, { readReceipts = true } = {}): Promise<void> {
  const [claim] = await db.select().from(claims).where(eq(claims.id, claimId));
  if (!claim) return;
  // Read new receipts with Gemini (or Google Document AI) when one is set up. Loaded lazily so tests need no Google libraries.
  if (readReceipts && await readingProvider(db)) {
    const { readUnreadReceipts } = await import("./receipts-google");
    await readUnreadReceipts(db, claimId);
  }
  await db.delete(checks).where(and(eq(checks.claimId, claimId), eq(checks.source, "rule")));

  const [job] = claim.jobCodeId ? await db.select().from(jobCodes).where(eq(jobCodes.id, claim.jobCodeId)) : [];
  const [claimant] = await db.select().from(users).where(eq(users.id, claim.claimantId));
  const lines = await db.select().from(claimLines).where(eq(claimLines.claimId, claimId)).orderBy(asc(claimLines.expenseDate), asc(claimLines.id));
  const cats = new Map((await db.select().from(expenseCategories)).map((c) => [c.id, c]));
  const atts = lines.length
    ? await db.select().from(attachments).where(and(eq(attachments.claimId, claimId), eq(attachments.status, "linked")))
    : [];
  const allSites = await db.select().from(clientSites);
  const sites = new Map(allSites.map((s) => [s.id, s]));
  const jobSites = job ? allSites.filter((s) => s.jobCodeId === job.id) : [];
  // Confidential jobs: never put the client's name in a stored message.
  const siteName = (s: (typeof allSites)[number]) => siteDisplayLabel(job, s, jobSites);
  const selfDups = sameClaimDuplicates(lines);
  // AI notes belong to lines that still exist (a deleted line must not leave its notes behind).
  await db.delete(checks).where(and(eq(checks.claimId, claimId), eq(checks.source, "ai"), lines.length ? notInArray(checks.claimLineId, lines.map((l) => l.id)) : isNotNull(checks.claimLineId)));
  const holidays = await db.select().from(publicHolidays);
  const officeTexts = (await db.select().from(offices)).map((o) => `${o.name} ${o.address}`);
  // Every trip of this claimant (mileage lines and planned site visits), on any job, for the daily and toll checks.
  const tripRows = await db
    .select({ date: claimLines.expenseDate, qty: claimLines.quantity, siteId: claimLines.clientSiteId, jobCodeId: claims.jobCodeId, categoryId: claimLines.categoryId })
    .from(claimLines)
    .innerJoin(claims, eq(claims.id, claimLines.claimId))
    .where(and(eq(claims.claimantId, claim.claimantId), ne(claims.status, "rejected")));
  const visitRows = await db
    .select({ date: siteVisitDays.visitDate, siteId: siteVisitDays.clientSiteId, jobCodeId: siteVisitPlans.jobCodeId })
    .from(siteVisitDays)
    .innerJoin(siteVisitPlans, eq(siteVisitPlans.id, siteVisitDays.planId))
    .where(eq(siteVisitPlans.claimantId, claim.claimantId));
  const trips: Trip[] = [
    ...tripRows.filter((r) => cats.get(r.categoryId)?.isMileage).map((r) => ({ date: r.date, km: r.qty ?? 0, jobCodeId: r.jobCodeId, siteId: r.siteId })),
    ...visitRows.map((r) => ({ date: r.date, km: 0, jobCodeId: r.jobCodeId, siteId: r.siteId })),
  ];

  const out: Array<typeof checks.$inferInsert> = [];
  // Limits for the awareness checks (Admin → Settings).
  const dailyKmLimit = await getSetting(db, "daily_km_limit", { jobCodeId: claim.jobCodeId });
  const tollPerKm = await getSetting(db, "toll_per_km_limit", { jobCodeId: claim.jobCodeId });
  const roundFrom = await getSetting(db, "round_amount_from", { jobCodeId: claim.jobCodeId });
  const add = (result: Result, checkType: string, message: string, claimLineId: number | null = null, clauseRef: string | null = null) =>
    out.push({ claimId, claimLineId, checkType, result, message, clauseRef, source: "rule" });

  // ---- job window
  if (job) {
    let bad = 0;
    for (const l of lines) {
      const w = lineWindow(job, claim, l.expenseDate);
      if (!w.ok) {
        bad++;
        add("red", "job_window", w.reason, l.id);
      }
    }
    if (!bad && lines.length) add("green", "job_window", `Job code ${job.code} is open and all dates are inside the project period.`);
  }

  // ---- other claims of the same person (not rejected, not this one)
  const otherLines = await db
    .select({
      id: claimLines.id,
      claimId: claimLines.claimId,
      date: claimLines.expenseDate,
      categoryId: claimLines.categoryId,
      amountMyr: claimLines.amountMyr,
      jobCodeId: claims.jobCodeId,
      claimNo: claims.claimNo,
    })
    .from(claimLines)
    .innerJoin(claims, eq(claims.id, claimLines.claimId))
    .where(and(eq(claims.claimantId, claim.claimantId), ne(claims.id, claimId), ne(claims.status, "rejected")));

  const tolPct = await getSetting(db, "mileage_tolerance_percent", { jobCodeId: claim.jobCodeId });
  const tolKm = await getSetting(db, "mileage_tolerance_km", { jobCodeId: claim.jobCodeId });
  const redPct = await getSetting(db, "mileage_red_percent", { jobCodeId: claim.jobCodeId });

  for (const l of lines) {
    const cat = cats.get(l.categoryId);
    if (!cat) continue;
    const lineAtts = atts.filter((a) => a.claimLineId === l.id);

    // ---- receipt required
    const rules = l.policyVersionId ? await rulesFor(db, l.policyVersionId, cat.id, l.subtypeId, claimant?.grade) : [];
    const needs = receiptRequired(cat, rules, l.amountMyr);
    if (needs && !lineAtts.length) add("red", "receipt_missing", `A receipt is required for ${cat.name} on ${fmtDate(l.expenseDate)} but none is attached.`, l.id);
    else if (needs) add("green", "receipt_missing", "Receipt attached.", l.id);

    // ---- same receipt file used elsewhere
    for (const a of lineAtts) {
      const dup = await db
        .select({ id: attachments.id, claimId: attachments.claimId, lineId: attachments.claimLineId })
        .from(attachments)
        .where(and(eq(attachments.sha256, a.sha256), ne(attachments.id, a.id)));
      // A statement legitimately backs several lines of the same claim (e.g. toll lines made from one statement).
      const statement = a.extracted && isComparable(a.extracted as ReceiptFacts) === false;
      const clash = dup.filter((d) => d.lineId !== null && d.lineId !== l.id && !(statement && d.claimId === claimId));
      if (clash.length) {
        const ids = [...new Set(clash.map((c) => c.claimId).filter((x): x is number => !!x))];
        const rej = ids.length ? await db.select().from(claims).where(and(inArray(claims.id, ids), ne(claims.status, "rejected"))) : [];
        if (rej.length) {
          const where = rej.map((c) => (c.id === claimId ? "another line of this claim" : c.claimNo)).join(", ");
          add("red", "receipt_duplicate", `The receipt file "${a.fileName}" is already used on ${where}.`, l.id);
        }
      }
    }

    // ---- possible duplicate
    const dups = otherLines.filter((o) => o.date === l.expenseDate && o.categoryId === l.categoryId && Math.abs(o.amountMyr - l.amountMyr) < 0.005);
    if (dups.length) add("amber", "duplicate", `Possible duplicate: ${[...new Set(dups.map((d) => d.claimNo))].join(", ")} has the same date, category and amount.`, l.id);

    if (selfDups.has(l.id)) add("amber", "duplicate", "Same expense appears twice in this claim.", l.id);

    // ---- cap reached
    if (l.amountClaimable < l.amountMyr) add("amber", "limit", l.calcNote ?? `Only ${rm(l.amountClaimable)} of ${rm(l.amountMyr)} is claimable.`, l.id);

    // ---- mileage
    if (cat.isMileage) {
      const site = l.clientSiteId ? sites.get(l.clientSiteId) : undefined;
      const q = l.quantity ?? 0;
      if (site && site.measuredBy === "staff") {
        add("amber", "mileage", `Distance for ${siteName(site)} was entered by staff and is not yet confirmed by an administrator.`, l.id);
        if (site.returnKmFromOffice && site.returnKmFromOffice > LIMITS.staffSiteKmMax) add("red", "mileage", `The distance entered for ${siteName(site)} (${site.returnKmFromOffice} km) is not plausible.`, l.id);
      } else if (site?.returnKmFromOffice) {
        const km = site.returnKmFromOffice;
        const diff = q - km;
        const pct = (Math.abs(diff) / km) * 100;
        if (Math.abs(diff) <= tolKm || pct <= tolPct) add("green", "mileage", `${q} km matches the measured return distance to ${siteName(site)} (${km} km).`, l.id);
        else {
          const word = diff > 0 ? "more" : "less";
          const msg = `Claimed ${q} km but the measured return distance to ${siteName(site)} is ${km} km (${Math.round(pct)}% ${word}).`;
          add(pct > redPct ? "red" : "amber", "mileage", msg, l.id);
        }
      } else {
        add("amber", "mileage", "No client site with a measured distance was chosen, so the distance could not be compared.", l.id);
      }
    }

    // ---- weekend, public holiday, round amounts: shown for awareness, never blocking
    if (isWeekend(l.expenseDate)) add("amber", "weekend", `${cat.isMileage ? "Weekend trip" : "Weekend expense"} on ${fmtDate(l.expenseDate)}, shown for awareness.`, l.id);
    const hol = holidayOn(l.expenseDate, holidays);
    if (hol) add("amber", "holiday", `${fmtDate(l.expenseDate)} is a public holiday (${hol.name}${/^national$/i.test(hol.scope) ? "" : `, ${hol.scope}`}), shown for awareness.`, l.id);
    if (cat.unit === "amount" && cat.needsReceipt && isRoundAmount(l.amountMyr, roundFrom)) add("amber", "round_amount", `Round amount (${rm(l.amountMyr)}): please check the receipt.`, l.id);

    // ---- is the place plausible for this job (simple rules; the AI check does a fuller version when Gemini is set up)
    if (job && !cat.isMileage && cat.kind === "project") {
      const facts = lineAtts.map((a) => (a.extracted as { supplier?: string | null; description?: string | null } | null)).filter(Boolean);
      const said = [l.description ?? "", ...facts.flatMap((f) => [f?.supplier ?? "", f?.description ?? ""])].filter(Boolean);
      const msg = placeMismatch(said, [...jobSites.map((s) => `${s.label} ${s.address}`), ...officeTexts]);
      if (msg) add("amber", "job_fit", msg, l.id);
    }

    // ---- same day under two job codes
    if (claim.jobCodeId) {
      const other = otherLines.find((o) => o.date === l.expenseDate && o.jobCodeId && o.jobCodeId !== claim.jobCodeId);
      if (other) add("amber", "two_jobs", `Claims on ${fmtDate(l.expenseDate)} appear under two job codes (also ${other.claimNo}).`, l.id);
    }
  }

  // ---- two client sites on the same day
  const byDay = new Map<string, Set<number>>();
  for (const l of lines) {
    if (!l.clientSiteId || !cats.get(l.categoryId)?.isMileage) continue;
    byDay.set(l.expenseDate, (byDay.get(l.expenseDate) ?? new Set()).add(l.clientSiteId));
  }
  for (const [d, set] of byDay) {
    if (set.size > 1) add("amber", "route", `Two client sites on ${fmtDate(d)}: a combined route may be shorter than two separate return trips.`);
  }

  // ---- daily kilometres (all of this person's trips that day, on any job)
  const mileDates = lines.filter((l) => cats.get(l.categoryId)?.isMileage).map((l) => l.expenseDate);
  for (const d of implausibleDays(trips, mileDates, dailyKmLimit)) {
    const first = lines.find((l) => l.expenseDate === d.date && cats.get(l.categoryId)?.isMileage);
    add("amber", "daily_km", `${d.km} km claimed on ${fmtDate(d.date)} in total; more than ${dailyKmLimit} km in one day is unusual.`, first?.id ?? null);
  }

  // ---- tolls and parking against the day's trips
  const tollLines = lines.filter((l) => cats.get(l.categoryId)?.isToll);
  const fmt = { date: fmtDate, rm };
  const findings = tollFindings(
    tollLines.map((l) => ({ lineId: l.id, date: l.expenseDate, amount: l.amountMyr, jobCodeId: claim.jobCodeId })),
    trips,
    fmt,
    { perKm: tollPerKm, min: TOLL_MIN_FLAG },
  );
  for (const f of findings) add("amber", f.kind === "no_trip" ? "toll_no_trip" : "toll_high", f.message, f.lineId);
  // Home -> site: a toll on a day when every site visited has a route without tolls (needs a Google Maps key and the person's home address).
  if (tollLines.length && claimant?.homeAddress) {
    const noTrip = new Set(findings.filter((f) => f.kind === "no_trip").map((f) => f.lineId));
    for (const l of tollLines) {
      if (noTrip.has(l.id)) continue;
      const siteIds = [...new Set(trips.filter((t) => t.date === l.expenseDate && t.jobCodeId === claim.jobCodeId && t.siteId).map((t) => t.siteId as number))];
      const answers = [] as Array<{ site: (typeof allSites)[number]; hasTolls: boolean }>;
      for (const sid of siteIds) {
        const site = sites.get(sid);
        const r = site ? await homeToSiteTolls(db, claimant.homeAddress, site.address) : null;
        if (site && r) answers.push({ site, hasTolls: r.hasTolls });
      }
      if (answers.length && answers.length === siteIds.length && answers.every((a) => !a.hasTolls)) {
        add("amber", "toll_route", `The route from home to ${answers.map((a) => siteName(a.site)).join(" and ")} has no tolls, but a toll of ${rm(l.amountMyr)} is claimed on ${fmtDate(l.expenseDate)}.`, l.id);
      }
    }
  }

  // ---- receipt contents vs what was typed (Gemini or Google Document AI)
  for (const l of lines) {
    const facts = atts
      .filter((a) => a.claimLineId === l.id && a.extracted && ["gemini", "google_docai"].includes((a.extracted as { source?: string }).source ?? ""))
      .map((a) => a.extracted as ReceiptFacts & { error?: string });
    if (!facts.length) continue;
    const ok = facts.filter((f) => !f.error);
    if (!ok.length) {
      add("amber", "receipt_match", "The receipt could not be read automatically; please check it by eye.", l.id);
      continue;
    }
    if (ok.every((f) => f.documentType === "not_an_expense")) {
      add("amber", "receipt_match", "The attached document does not look like an expense receipt; please check it.", l.id);
      continue;
    }
    const cmp = compareReceipt(l, ok.filter(isComparable), (n, c) => (c.toUpperCase() === "MYR" ? rm(n) : `${c} ${n.toFixed(2)}`));
    if (cmp) add(cmp.result, "receipt_match", cmp.message, l.id);
  }

  if (out.length) await db.insert(checks).values(out);
}
