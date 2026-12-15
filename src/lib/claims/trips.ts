import { and, eq, ne } from "drizzle-orm";
import type { DB } from "@/db";
import { claimLines, claims, clientSites, expenseCategories, jobCodes, siteVisitDays, siteVisitPlans } from "@/db/schema";
import { siteDisplayLabel } from "./labels";
import type { VisitDay } from "./rule-checks";

/**
 * The days this person went to a client site on this job: planned site-visit days plus mileage lines that name a site
 * (any claim that is not rejected). Used to match toll statements to visits.
 */
export async function visitDaysFor(db: DB, userId: number, jobCodeId: number): Promise<VisitDay[]> {
  const [job] = await db.select().from(jobCodes).where(eq(jobCodes.id, jobCodeId));
  if (!job) return [];
  const sites = await db.select().from(clientSites).where(eq(clientSites.jobCodeId, jobCodeId));
  const label = new Map(sites.map((s) => [s.id, siteDisplayLabel(job, s, sites)]));
  const planned = await db
    .select({ date: siteVisitDays.visitDate, siteId: siteVisitDays.clientSiteId })
    .from(siteVisitDays)
    .innerJoin(siteVisitPlans, eq(siteVisitPlans.id, siteVisitDays.planId))
    .where(and(eq(siteVisitPlans.claimantId, userId), eq(siteVisitPlans.jobCodeId, jobCodeId)));
  const lines = await db
    .select({ date: claimLines.expenseDate, siteId: claimLines.clientSiteId })
    .from(claimLines)
    .innerJoin(claims, eq(claims.id, claimLines.claimId))
    .innerJoin(expenseCategories, eq(expenseCategories.id, claimLines.categoryId))
    .where(and(eq(claims.claimantId, userId), eq(claims.jobCodeId, jobCodeId), ne(claims.status, "rejected"), eq(expenseCategories.isMileage, true)));
  const seen = new Set<string>();
  const out: VisitDay[] = [];
  for (const r of [...planned, ...lines]) {
    const k = `${r.date}|${r.siteId}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ date: r.date, siteId: r.siteId, siteLabel: r.siteId ? (label.get(r.siteId) ?? null) : null });
  }
  return out;
}
