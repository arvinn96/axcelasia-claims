import { and, eq, gte, isNull, lte, or } from "drizzle-orm";
import type { DB } from "@/db";
import { delegations, users, type Claim, type User } from "@/db/schema";
import { today } from "@/lib/dates";

/**
 * Draft or returned claims can be edited by the claimant, and by a delegate who prepared them
 * only while the delegation from the claimant is in force today.
 */
export async function canEditClaim(db: DB, user: Pick<User, "id">, claim: Pick<Claim, "status" | "claimantId" | "preparedById">): Promise<boolean> {
  if (claim.status !== "draft" && claim.status !== "returned") return false;
  if (claim.claimantId === user.id) return true;
  if (claim.preparedById !== user.id) return false;
  return (await principalsFor(db, user.id)).some((p) => p.id === claim.claimantId);
}

/** People this user may currently prepare claims for. */
export async function principalsFor(db: DB, delegateId: number): Promise<User[]> {
  const t = today();
  const rows = await db
    .select({ u: users })
    .from(delegations)
    .innerJoin(users, eq(users.id, delegations.onBehalfOfId))
    .where(and(eq(delegations.delegateId, delegateId), lte(delegations.validFrom, t), or(isNull(delegations.validTo), gte(delegations.validTo, t)), eq(users.active, true)));
  const seen = new Map<number, User>();
  for (const r of rows) seen.set(r.u.id, r.u);
  return [...seen.values()];
}
