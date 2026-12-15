"use server";

import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { attachments, checks, claimLines, claims, siteVisitPlans } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { inTx } from "@/lib/finance/common";

export async function deleteSelectedDrafts(ids: number[]) {
  const user = await requireUser();
  if (!Array.isArray(ids) || !ids.length || ids.some((id) => !Number.isInteger(id) || id < 1 || id > 2147483647)) {
    return { ok: false as const, message: "Select drafts to delete." };
  }
  const wanted = [...new Set(ids)];
  const db = await getDb();
  const result = await inTx(db, async (tx) => {
    const drafts = await tx.select().from(claims)
      .where(and(inArray(claims.id, wanted), eq(claims.claimantId, user.id), eq(claims.status, "draft"), isNull(claims.submittedAt)))
      .orderBy(claims.id).for("update");
    if (drafts.length !== wanted.length) return { ok: false as const, message: "A selected claim is no longer one of your drafts. Refresh the list and try again." };

    const lines = await tx.select({ id: claimLines.id }).from(claimLines).where(inArray(claimLines.claimId, wanted));
    await tx.update(attachments).set({ claimId: null, claimLineId: null, status: "unsorted" })
      .where(or(inArray(attachments.claimId, wanted), lines.length ? inArray(attachments.claimLineId, lines.map(({ id }) => id)) : undefined));
    await tx.update(siteVisitPlans).set({ claimId: null }).where(inArray(siteVisitPlans.claimId, wanted));
    await tx.delete(checks).where(inArray(checks.claimId, wanted));
    await tx.delete(claimLines).where(inArray(claimLines.claimId, wanted));
    await tx.delete(claims).where(inArray(claims.id, wanted));
    for (const draft of drafts) await audit(tx, user.id, "claim", draft.id, "delete_draft", draft);
    return { ok: true as const, message: `${drafts.length} draft${drafts.length === 1 ? "" : "s"} deleted. Any receipts are back with the people who uploaded them.` };
  });
  if (result.ok) {
    for (const path of ["/", "/claims", "/claims/inbox", "/claims/new", "/site-visits"]) revalidatePath(path);
    revalidatePath("/claims/[id]", "page");
  }
  return result;
}
