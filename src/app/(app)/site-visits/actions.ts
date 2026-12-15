"use server";

import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { clientSites } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { today } from "@/lib/dates";
import { membershipRole } from "@/lib/jobcodes";
import { createSiteVisitPlan, editableVisitClaim, type NewSiteInput } from "@/lib/claims/sitevisits";
import { isRealDate, parseId } from "@/lib/claims/validate";

const s = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" ? v.trim() : "";
};
/** Optional RM amount: blank = none, otherwise a number of zero or more. NaN marks an invalid entry. */
const toll = (f: FormData, k: string): number | null => {
  const v = s(f, k);
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : Number.NaN;
};
const dates = (f: FormData, k: string) => (f.getAll(k) as string[]).filter((d) => typeof d === "string" && isRealDate(d) && d <= today());

export async function createPlan(formData: FormData) {
  const user = await requireUser();
  const db = await getDb();
  const claimField = s(formData, "claimId");
  const claimId = parseId(claimField);
  const jobCodeId = parseId(s(formData, "jobCodeId")) ?? 0;
  const categoryId = parseId(s(formData, "categoryId")) ?? 0;
  const startOfficeId = parseId(s(formData, "startOfficeId")) ?? 0;
  const back = (msg: string): never => {
    const query = new URLSearchParams({ error: msg });
    if (claimId) query.set("claim", String(claimId));
    if (jobCodeId) query.set("job", String(jobCodeId));
    if (categoryId) query.set("vehicle", String(categoryId));
    if (startOfficeId) query.set("office", String(startOfficeId));
    redirect(`/site-visits/new?${query}`);
  };
  const target = claimId ? await editableVisitClaim(db, user, claimId) : null;
  if (claimField && (!target || target.jobCodeId !== jobCodeId)) return back("This claim is no longer available for site visits.");
  if (!jobCodeId || !(await membershipRole(db, target?.claimantId ?? user.id, jobCodeId))) return back("Choose one of your job codes.");
  if (!categoryId) return back("Choose a vehicle.");
  if (!startOfficeId) return back("Choose a start office.");

  const existing = await db.select().from(clientSites).where(eq(clientSites.jobCodeId, jobCodeId));
  const visits: Array<{ siteId: number; dates: string[]; tollReturn?: number | null }> = [];
  for (const site of existing) {
    const d = dates(formData, `days_site_${site.id}`);
    const t = toll(formData, `toll_site_${site.id}`);
    if (t !== null && Number.isNaN(t)) return back(`The toll for ${site.label} must be an amount in RM, zero or more.`);
    if (d.length) visits.push({ siteId: site.id, dates: d, tollReturn: t });
  }
  const newSites: NewSiteInput[] = [];
  for (let i = 0; i < 2; i++) {
    const label = s(formData, `newLabel_${i}`);
    if (!label) continue;
    const address = s(formData, `newAddress_${i}`);
    const km = Number(s(formData, `newKm_${i}`));
    const d = dates(formData, `days_new_${i}`);
    if (label.length > 200) return back("A location label can be up to 200 characters.");
    if (!address || address.length > 500 || !(km > 0)) return back(`New location "${label}" needs an address (up to 500 characters) and a return distance in km.`);
    if (km > 1000) return back(`The return distance for "${label}" cannot be more than 1,000 km.`);
    if (!d.length) return back(`Pick at least one day for the new location "${label}".`);
    const t = toll(formData, `newToll_${i}`);
    if (t !== null && Number.isNaN(t)) return back(`The toll for "${label}" must be an amount in RM, zero or more.`);
    newSites.push({ label, address, km, dates: d, tollReturn: t });
  }

  // new locations are created inside the same transaction as the plan, marked as entered by staff
  const r = await createSiteVisitPlan(db, user, { claimId: claimId ?? undefined, jobCodeId, categoryId, startOfficeId, visits, newSites });
  if (!r.ok) return back(r.error);
  const skipped = r.skipped.length ? ` Skipped because they were already claimed: ${r.skipped.join(", ")}.` : "";
  const tolls = r.tollLines
    ? ` ${r.tollLines} toll line${r.tollLines === 1 ? "" : "s"} added from your usual tolls; upload your Touch 'n Go statement or receipts in the inbox and they will be matched to these lines.`
    : " Add your tolls: upload your Touch 'n Go statement or receipts, then add toll lines.";
  redirect(`/claims/${r.claimId}?notice=${encodeURIComponent(`${r.lines} mileage line${r.lines === 1 ? "" : "s"} added.${tolls}${skipped}`)}`);
}
