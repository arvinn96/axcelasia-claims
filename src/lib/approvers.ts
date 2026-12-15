import { and, eq, inArray } from "drizzle-orm";
import type { DB } from "@/db";
import { jobCodeMembers, users, type Claim, type User } from "@/db/schema";
import { getSetting } from "./settings";

/**
 * Who may approve a claim.
 * - Project claim (has job code): approvers and leads on that job code, never the claimant or the
 *   delegate who prepared it. If no engagement lead remains (e.g. the claimant is the only lead),
 *   the claimant's line manager is added; if there is none either, approvers on the job may sign off,
 *   so a claim can always be decided.
 * - Benefit claim (no job code): the claimant's line manager (reports_to).
 * Nobody approves a claim they made or prepared.
 */
type ClaimRef = Pick<Claim, "jobCodeId" | "claimantId"> & { preparedById?: number | null };

function excluded(claim: ClaimRef) {
  return new Set([claim.claimantId, claim.preparedById].filter((x): x is number => !!x));
}

async function lineManagerOf(db: DB, claim: ClaimRef): Promise<number | null> {
  const [claimant] = await db.select().from(users).where(eq(users.id, claim.claimantId));
  const m = claimant?.reportsToId ?? null;
  return m && !excluded(claim).has(m) ? m : null;
}

/** People who can give the final sign-off on a claim above the threshold: leads on the job, else the line manager. */
export async function finalSignoffIds(db: DB, claim: ClaimRef): Promise<number[]> {
  const ex = excluded(claim);
  if (!claim.jobCodeId) {
    const m = await lineManagerOf(db, claim);
    return m ? [m] : [];
  }
  const leads = await db
    .select()
    .from(jobCodeMembers)
    .where(and(eq(jobCodeMembers.jobCodeId, claim.jobCodeId), eq(jobCodeMembers.role, "lead")));
  const ids = leads.map((r) => r.userId).filter((id) => !ex.has(id));
  if (ids.length) return ids;
  const m = await lineManagerOf(db, claim);
  if (m) return [m];
  // The claimant is the most senior person (only lead, no line manager): any approver on the job may sign off.
  const approversOnJob = await db
    .select()
    .from(jobCodeMembers)
    .where(and(eq(jobCodeMembers.jobCodeId, claim.jobCodeId), eq(jobCodeMembers.role, "approver")));
  return approversOnJob.map((r) => r.userId).filter((id) => !ex.has(id));
}

export async function approverIdsForClaim(db: DB, claim: ClaimRef): Promise<number[]> {
  const ex = excluded(claim);
  if (claim.jobCodeId) {
    const rows = await db
      .select()
      .from(jobCodeMembers)
      .where(and(eq(jobCodeMembers.jobCodeId, claim.jobCodeId), inArray(jobCodeMembers.role, ["approver", "lead"])));
    const ids = new Set(rows.map((r) => r.userId).filter((id) => !ex.has(id)));
    for (const id of await finalSignoffIds(db, claim)) ids.add(id);
    return [...ids];
  }
  const m = await lineManagerOf(db, claim);
  return m ? [m] : [];
}

export async function canApprove(db: DB, user: User, claim: ClaimRef): Promise<boolean> {
  if (excluded(claim).has(user.id)) return false;
  return (await approverIdsForClaim(db, claim)).includes(user.id);
}

/** Claims above the threshold need the engagement lead's sign-off (project claims only). */
export async function needsLeadSignoff(db: DB, claim: Pick<Claim, "jobCodeId" | "totalClaimable">): Promise<boolean> {
  if (!claim.jobCodeId) return false;
  const threshold = await getSetting(db, "second_signoff_threshold", { jobCodeId: claim.jobCodeId });
  return claim.totalClaimable > threshold;
}

/** May this user give the final approval (not just a recommendation)? */
export async function canGiveFinalApproval(db: DB, user: User, claim: ClaimRef & Pick<Claim, "totalClaimable">): Promise<boolean> {
  if (!(await canApprove(db, user, claim))) return false;
  if (!(await needsLeadSignoff(db, claim))) return true;
  return (await finalSignoffIds(db, claim)).includes(user.id);
}

export async function isLeadOn(db: DB, userId: number, jobCodeId: number): Promise<boolean> {
  const [m] = await db
    .select()
    .from(jobCodeMembers)
    .where(and(eq(jobCodeMembers.jobCodeId, jobCodeId), eq(jobCodeMembers.userId, userId), eq(jobCodeMembers.role, "lead")));
  return !!m;
}

/** Who may open a claim and its receipts: claimant, preparer, its approvers, leads/approvers on the job, finance, admins. */
export async function canViewClaim(db: DB, user: User, claim: Claim): Promise<boolean> {
  if (user.isAdmin || user.isFinance) return true;
  if (claim.claimantId === user.id || claim.preparedById === user.id) return true;
  if ((await approverIdsForClaim(db, claim)).includes(user.id)) return true;
  if (claim.jobCodeId) {
    const [m] = await db
      .select()
      .from(jobCodeMembers)
      .where(and(eq(jobCodeMembers.jobCodeId, claim.jobCodeId), eq(jobCodeMembers.userId, user.id), inArray(jobCodeMembers.role, ["approver", "lead"])));
    if (m) return true;
  }
  const [claimant] = await db.select().from(users).where(eq(users.id, claim.claimantId));
  return claimant?.reportsToId === user.id; // line manager team view
}
