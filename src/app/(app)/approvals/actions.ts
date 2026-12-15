"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { users, advances } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { audit, notify } from "@/lib/audit";
import { CONFLICT_MESSAGE, UserError, errorUrl, inTx, parseId, str } from "@/lib/finance/common";
import { decideClaimCore } from "@/lib/finance/decide";

const intent = z.enum(["approve", "return", "reject"]);

/** Approver's decision on a claim: approve (with per-line amounts), return for correction, or reject. */
export async function decideClaim(formData: FormData) {
  const user = await requireUser();
  const claimId = parseId(formData.get("claimId"));
  if (!claimId) redirect(`/approvals?error=${encodeURIComponent("That claim does not exist.")}`);
  const back = `/approvals/${claimId}`;
  let done = "Your decision was saved.";
  try {
    const parsedIntent = intent.safeParse(formData.get("intent"));
    if (!parsedIntent.success) throw new UserError("Choose approve, return or reject.");
    const db = await getDb();
    const res = await decideClaimCore(db, user, claimId, {
      action: parsedIntent.data,
      comment: str(formData, "comment"),
      lineInput: (l) => ({ decision: str(formData, `decision_${l.id}`) === "reject" ? "reject" : "approve", amountRaw: str(formData, `amount_${l.id}`), remark: str(formData, `remark_${l.id}`) }),
    });
    if (res.outcome === "recommended") done = res.message;
    revalidatePath("/approvals");
    revalidatePath(back);
    revalidatePath("/finance");
    revalidatePath("/processing");
  } catch (e) {
    redirect(errorUrl(back, e));
  }
  redirect(`/approvals?done=${encodeURIComponent(done)}`);
}

/** Line manager decides an advance. */
export async function decideAdvance(formData: FormData) {
  const user = await requireUser();
  const id = parseId(formData.get("advanceId"));
  if (!id) redirect(`/approvals?error=${encodeURIComponent("That advance does not exist.")}`);
  const back = `/approvals/advances/${id}`;
  try {
    const parsedDecision = z.enum(["approve", "reject"]).safeParse(formData.get("decision"));
    if (!parsedDecision.success) throw new UserError("Choose approve or reject.");
    const decision = parsedDecision.data;
    const comment = str(formData, "comment");
    if (decision === "reject" && !comment) throw new UserError("Please give a reason for rejecting this advance.");
    const db = await getDb();
    const [adv] = await db.select().from(advances).where(eq(advances.id, id));
    if (!adv) throw new UserError("Advance not found.");
    const [claimant] = await db.select().from(users).where(eq(users.id, adv.claimantId));
    if (!claimant || claimant.id === user.id || claimant.reportsToId !== user.id) throw new UserError("Only the line manager can decide this advance.");
    if (adv.status !== "pending") throw new UserError("This advance has already been decided.");
    const status = decision === "approve" ? "approved" : "rejected";
    await inTx(db, async (tx) => {
      const changed = await tx
        .update(advances)
        .set({ status, approverId: user.id, approverComment: comment || null })
        .where(and(eq(advances.id, id), eq(advances.status, "pending")))
        .returning({ id: advances.id });
      if (changed.length !== 1) throw new UserError(CONFLICT_MESSAGE);
      await audit(tx, user.id, "advance", id, decision, { status: adv.status }, { status, comment });
      await notify(tx, adv.claimantId, `Your advance of RM ${adv.amount.toFixed(2)} was ${status}${comment ? `: ${comment}` : "."}`, "/advances");
      if (status === "approved") {
        const fin = await tx.select().from(users).where(and(eq(users.isFinance, true), eq(users.active, true)));
        for (const f of fin) await notify(tx, f.id, `An advance of RM ${adv.amount.toFixed(2)} for ${claimant.name} is approved and ready to pay.`, "/finance/advances");
      }
    });
    revalidatePath("/approvals");
    revalidatePath("/finance/advances");
    revalidatePath("/advances");
  } catch (e) {
    redirect(errorUrl(back, e));
  }
  redirect(`/approvals?done=${encodeURIComponent("Advance decision saved.")}`);
}
