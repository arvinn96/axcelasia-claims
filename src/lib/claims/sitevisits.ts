import { and, eq, desc, ne, inArray } from "drizzle-orm";
import type { DB } from "@/db";
import { claimLines, claims, clientSites, expenseCategories, jobCodes, offices, siteVisitDays, siteVisitPlans, users, type User } from "@/db/schema";
import { audit } from "@/lib/audit";
import { round2 } from "@/lib/money";
import { today, fmtDate } from "@/lib/dates";
import { membershipRole } from "@/lib/jobcodes";
import { nextClaimNo } from "@/lib/numbering";
import { addClaimLine, recalcClaim } from "./service";
import { lineWindow, runChecks } from "./checks";
import { siteDisplayLabel } from "./labels";
import { isRealDate, LIMITS } from "./validate";
import { measureReturnKm } from "@/lib/google/maps";
import { canEditClaim } from "./access";

export type NewSiteInput = { label: string; address: string; km: number; dates: string[]; /** Usual return toll from home to this site, RM (optional). */ tollReturn?: number | null };

export type VisitInput = {
  jobCodeId: number;
  claimId?: number;
  categoryId: number;
  startOfficeId: number;
  visits: Array<{ siteId: number; dates: string[]; /** Usual return toll from home to this site, RM (optional). */ tollReturn?: number | null }>;
  /** Locations entered by staff. They are created in the same transaction as the plan, marked as entered by staff. */
  newSites?: NewSiteInput[];
};

class Stop extends Error {}

export async function editableVisitClaim(db: DB, user: User, claimId: number, lock = false) {
  const query = db.select().from(claims).where(eq(claims.id, claimId));
  const [claim] = await (lock ? query.for("update") : query);
  if (!claim?.jobCodeId || !(await canEditClaim(db, user, claim))) return null;
  return claim;
}

/**
 * Add visits to the chosen claim, or use the user's latest draft for the job when no claim is chosen.
 * A new draft is created when needed. A failure rolls back the plan and lines together.
 * Days already claimed for the same site (in any claim that is not rejected) are skipped and reported.
 */
export async function createSiteVisitPlan(
  db: DB,
  user: User,
  input: VisitInput,
): Promise<{ ok: true; claimId: number; planId: number; lines: number; tollLines: number; skipped: string[] } | { ok: false; error: string }> {
  const [job] = await db.select().from(jobCodes).where(eq(jobCodes.id, input.jobCodeId));
  const [cat] = await db.select().from(expenseCategories).where(eq(expenseCategories.id, input.categoryId));
  if (!job || !cat || !cat.isMileage || cat.kind !== "project" || !cat.active) return { ok: false, error: "Choose a job code and a mileage vehicle." };
  const target = input.claimId ? await editableVisitClaim(db, user, input.claimId) : null;
  if (input.claimId && target?.jobCodeId !== job.id) return { ok: false, error: "This claim is no longer available for site visits." };
  const claimantId = target?.claimantId ?? user.id;
  if (!(await membershipRole(db, claimantId, job.id))) return { ok: false, error: "The claimant must be a member of this job code." };
  const [office] = await db.select().from(offices).where(eq(offices.id, input.startOfficeId));
  if (!office) return { ok: false, error: "Choose a start office." };

  const newSites = input.newSites ?? [];
  const visits = input.visits.filter((v) => v.dates.length);
  if (!visits.length && !newSites.some((n) => n.dates.length)) return { ok: false, error: "Pick at least one day for at least one location." };

  const okToll = (n: number | null | undefined) => n == null || (Number.isFinite(n) && n >= 0 && n <= LIMITS.amountMax);
  if (![...visits, ...newSites].every((v) => okToll(v.tollReturn))) return { ok: false, error: "A toll amount must be zero or more." };
  const wantsToll = [...visits, ...newSites].some((v) => (v.tollReturn ?? 0) > 0);
  const [tollCat] = wantsToll
    ? await db.select().from(expenseCategories).where(and(eq(expenseCategories.isToll, true), eq(expenseCategories.active, true), eq(expenseCategories.kind, "project")))
    : [];
  if (wantsToll && !tollCat) return { ok: false, error: "There is no parking and toll category set up. Ask an administrator." };

  const sites = await db.select().from(clientSites).where(eq(clientSites.jobCodeId, job.id));
  const siteMap = new Map(sites.map((s) => [s.id, s]));
  const t = today();
  const checkDates = (dates: string[]): string | null => {
    for (const d of dates) {
      if (!isRealDate(d)) return `"${d}" is not a real date.`;
      if (d > t) return "Site visit days cannot be in the future.";
      const w = lineWindow(job, target ?? { status: "draft", submittedAt: null }, d);
      if (!w.ok) return w.reason;
    }
    return null;
  };
  for (const v of visits) {
    const s = siteMap.get(v.siteId);
    if (!s) return { ok: false, error: "A chosen location does not belong to this job code." };
    if (!s.returnKmFromOffice || s.returnKmFromOffice <= 0) return { ok: false, error: `${s.label} has no return distance yet.` };
    const bad = checkDates(v.dates);
    if (bad) return { ok: false, error: bad };
  }
  for (const n of newSites) {
    if (!n.label || n.label.length > 200) return { ok: false, error: "A new location needs a label of up to 200 characters." };
    if (!n.address || n.address.length > 500) return { ok: false, error: `New location "${n.label}" needs an address of up to 500 characters.` };
    if (!(n.km > 0) || n.km > LIMITS.staffSiteKmMax) return { ok: false, error: `The return distance for "${n.label}" must be above 0 and at most ${LIMITS.staffSiteKmMax} km.` };
    if (!n.dates.length) return { ok: false, error: `Pick at least one day for the new location "${n.label}".` };
    const bad = checkDates(n.dates);
    if (bad) return { ok: false, error: bad };
  }

  // Ask Google Maps (when a key is set) to measure each new location; outside the transaction because it uses the network.
  const measured = new Map<number, number>();
  for (const [i, n] of newSites.entries()) {
    const km = await measureReturnKm(db, office.address, n.address);
    if (km && km > 0 && km <= LIMITS.staffSiteKmMax) measured.set(i, km);
  }

  try {
    return await db.transaction(async (txRaw) => {
      const tx = txRaw as unknown as DB;
      // Prevent two plans from claiming the same site and date across different drafts.
      await tx.select({ id: users.id }).from(users).where(eq(users.id, claimantId)).for("update");
      let claim = target ? await editableVisitClaim(tx, user, target.id, true) : null;
      if (target && claim?.jobCodeId !== job.id) throw new Stop("This claim is no longer available for site visits.");
      const allVisits = [...visits];
      const tollBySite = new Map<number, number>();
      for (const v of visits) if ((v.tollReturn ?? 0) > 0) tollBySite.set(v.siteId, round2(v.tollReturn!));
      for (const [i, n] of newSites.entries()) {
        const google = measured.get(i);
        const [site] = await tx
          .insert(clientSites)
          .values({ jobCodeId: job.id, label: n.label, address: n.address, returnKmFromOffice: google ?? n.km, measuredBy: google ? "google" : "staff", createdById: user.id })
          .returning();
        await audit(tx, user.id, "client_site", site.id, "create", undefined, site);
        siteMap.set(site.id, site);
        allVisits.push({ siteId: site.id, dates: n.dates });
        if ((n.tollReturn ?? 0) > 0) tollBySite.set(site.id, round2(n.tollReturn!));
      }
      const jobSites = [...siteMap.values()];

      // days already claimed for the same site by this person in any claim that is not rejected
      const siteIds = allVisits.map((v) => v.siteId);
      const claimed = await tx
        .select({ siteId: claimLines.clientSiteId, date: claimLines.expenseDate })
        .from(claimLines)
        .innerJoin(claims, eq(claims.id, claimLines.claimId))
        .where(and(eq(claims.claimantId, claimantId), ne(claims.status, "rejected"), inArray(claimLines.clientSiteId, siteIds)));
      const taken = new Set(claimed.map((c) => `${c.siteId}|${c.date}`));
      const skipped: string[] = [];
      const todo: Array<{ siteId: number; date: string }> = [];
      for (const v of allVisits) {
        const s = siteMap.get(v.siteId)!;
        for (const d of [...new Set(v.dates)].sort()) {
          if (taken.has(`${s.id}|${d}`)) skipped.push(`${fmtDate(d)} (${siteDisplayLabel(job, s, jobSites)})`);
          else todo.push({ siteId: s.id, date: d });
        }
      }
      if (!todo.length) throw new Stop(`Every chosen day is already claimed for those locations: ${skipped.join(", ")}.`);

      if (!claim) {
        const [draft] = await tx
          .select()
          .from(claims)
          .where(and(eq(claims.claimantId, claimantId), eq(claims.jobCodeId, job.id), eq(claims.status, "draft")))
          .orderBy(desc(claims.id))
          .limit(1)
          .for("update");
        claim = draft ?? null;
      }
      if (!claim) {
        [claim] = await tx
          .insert(claims)
          .values({ claimNo: await nextClaimNo(tx), claimantId, jobCodeId: job.id, title: `Site visits, ${job.code}`, status: "draft" })
          .returning();
        await audit(tx, user.id, "claim", claim.id, "create", undefined, { claimNo: claim.claimNo, jobCodeId: job.id });
      }

      const [plan] = await tx
        .insert(siteVisitPlans)
        .values({ claimantId, jobCodeId: job.id, startOfficeId: office.id, categoryId: cat.id, claimId: claim.id })
        .returning();
      const chargeable = job.billable && job.billingBasis !== "not_billable";
      let lines = 0;
      let tollLines = 0;
      for (const { siteId, date } of todo) {
        const window = lineWindow(job, claim, date);
        if (!window.ok) throw new Stop(window.reason);
        const s = siteMap.get(siteId)!;
        await tx.insert(siteVisitDays).values({ planId: plan.id, clientSiteId: s.id, visitDate: date });
        const r = await addClaimLine(tx, {
          claimId: claim.id,
          expenseDate: date,
          categoryId: cat.id,
          description: `Office → ${siteDisplayLabel(job, s, jobSites)} → office`,
          quantity: s.returnKmFromOffice!,
          chargeable,
          clientSiteId: s.id,
          siteVisitPlanId: plan.id,
        });
        if (!r.ok) throw new Stop(r.error);
        lines++;
        const toll = tollBySite.get(s.id);
        if (toll && tollCat) {
          // Planned toll from home: the statement or receipt is the evidence (the category's receipt rule shows "receipt missing" until it is attached).
          const t = await addClaimLine(tx, {
            claimId: claim.id,
            expenseDate: date,
            categoryId: tollCat.id,
            description: `Toll: home ↔ ${siteDisplayLabel(job, s, jobSites)}`,
            amountRequested: toll,
            chargeable,
            clientSiteId: s.id,
            siteVisitPlanId: plan.id,
          });
          if (!t.ok) throw new Stop(t.error);
          tollLines++;
        }
      }
      await recalcClaim(tx, claim.id);
      await runChecks(tx, claim.id);
      await audit(tx, user.id, "site_visit_plan", plan.id, "create", undefined, { claimId: claim.id, lines, tollLines, skipped: skipped.length });
      return { ok: true as const, claimId: claim.id, planId: plan.id, lines, tollLines, skipped };
    });
  } catch (e) {
    if (e instanceof Stop) return { ok: false, error: e.message };
    throw e;
  }
}
