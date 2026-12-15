import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import type { DB } from "@/db";
import { jobCodeMembers, type User } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/db";

export type RecoveryAccess = { user: User; full: boolean; jobIds: number[] | null };

/** Job codes where this person is an engagement lead. */
export async function leadJobIds(db: DB, userId: number): Promise<number[]> {
  const rows = await db.select().from(jobCodeMembers).where(and(eq(jobCodeMembers.userId, userId), eq(jobCodeMembers.role, "lead")));
  return [...new Set(rows.map((r) => r.jobCodeId))];
}

/**
 * Recovery and project summaries: finance and admins see every job code; an engagement lead sees only the
 * job codes they lead (read only). Anyone else is sent to the "no access" page.
 */
export async function requireRecoveryAccess(): Promise<RecoveryAccess> {
  const user = await requireUser();
  if (user.isFinance || user.isAdmin) return { user, full: true, jobIds: null };
  const ids = await leadJobIds(await getDb(), user.id);
  if (!ids.length) redirect("/forbidden");
  return { user, full: false, jobIds: ids };
}
