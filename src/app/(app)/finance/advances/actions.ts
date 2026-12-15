"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { advanceSettlements, advances, claims, users } from "@/db/schema";
import { requireAdmin, requireFinance } from "@/lib/auth";
import { today } from "@/lib/dates";
import { audit, notify } from "@/lib/audit";
import { round2 } from "@/lib/money";
import { CONFLICT_MESSAGE, MAX_AMOUNT, UserError, errorUrl, inTx, isRealDate, str } from "@/lib/finance/common";

const back = "/finance/advances";

export async function recordAdvancePayment(formData: FormData) {
  const user = await requireFinance();
  try {
    const v = z
      .object({
        advanceId: z.coerce.number().int().positive(),
        paidDate: z
          .string()
          .refine(isRealDate, "Paid date must be a real date.")
          .refine((d) => d <= today(), "Paid date cannot be in the future."),
        paymentRef: z.string().trim().min(1, "Payment reference is required.").max(100, "Payment reference is too long."),
      })
      .safeParse({ advanceId: formData.get("advanceId"), paidDate: formData.get("paidDate"), paymentRef: formData.get("paymentRef") });
    if (!v.success) throw new UserError(v.error.issues[0].message);
    const db = await getDb();
    const [adv] = await db.select().from(advances).where(eq(advances.id, v.data.advanceId));
    if (!adv || adv.status !== "approved") throw new UserError("Only approved advances can be marked as paid.");
    await inTx(db, async (tx) => {
      const changed = await tx
        .update(advances)
        .set({ status: "paid", paidDate: v.data.paidDate, paymentRef: v.data.paymentRef })
        .where(and(eq(advances.id, adv.id), eq(advances.status, "approved")))
        .returning({ id: advances.id });
      if (changed.length !== 1) throw new UserError(CONFLICT_MESSAGE);
      await audit(tx, user.id, "advance", adv.id, "paid", { status: adv.status }, { status: "paid", paidDate: v.data.paidDate, paymentRef: v.data.paymentRef });
      await notify(tx, adv.claimantId, `Your advance of RM ${adv.amount.toFixed(2)} was paid (ref ${v.data.paymentRef}).`, "/advances");
    });
    revalidatePath(back);
    revalidatePath("/advances");
  } catch (e) {
    redirect(errorUrl(back, e));
  }
  redirect(`${back}?done=Payment+recorded`);
}

/** B20: settle (part of) a paid advance against one specific approved claim of the same person. */
export async function recordAdvanceSettlement(formData: FormData) {
  const user = await requireFinance();
  try {
    const v = z
      .object({
        advanceId: z.coerce.number().int().positive(),
        claimId: z.coerce.number({ message: "Choose the claim this advance is settled against." }).int("Choose the claim this advance is settled against.").positive("Choose the claim this advance is settled against."),
        amount: z.coerce.number({ message: "Enter an amount settled." }).finite("Enter an amount settled.").positive("Enter an amount settled.").max(MAX_AMOUNT, "That amount is too large."),
      })
      .safeParse({ advanceId: formData.get("advanceId"), claimId: formData.get("claimId"), amount: formData.get("amount") });
    if (!v.success) throw new UserError(v.error.issues[0].message);
    const db = await getDb();
    const [adv] = await db.select().from(advances).where(eq(advances.id, v.data.advanceId));
    if (!adv || adv.status !== "paid") throw new UserError("Only paid advances can be settled.");
    await inTx(db, async (tx) => {
      const [claim] = await tx.select().from(claims).where(eq(claims.id, v.data.claimId)).for("update");
      if (!claim || claim.claimantId !== adv.claimantId || (claim.status !== "approved" && claim.status !== "processed"))
        throw new UserError("Choose an approved or paid claim of the same person.");
      if (claim.payrollRunId) throw new UserError("This claim is in a payment run. Settle the advance before preparing the payment run.");
      const outstanding = round2(adv.amount - adv.amountSettled);
      const prior = await tx.select().from(advanceSettlements).where(eq(advanceSettlements.claimId, claim.id));
      const claimLeft = round2((claim.totalApproved ?? 0) - prior.reduce((acc, row) => acc + row.amount, 0));
      const amount = round2(v.data.amount);
      if (amount > outstanding) throw new UserError(`That is more than the outstanding RM ${outstanding.toFixed(2)}.`);
      if (amount > claimLeft) throw new UserError(`${claim.claimNo} has only RM ${Math.max(0, claimLeft).toFixed(2)} left to set the advance against.`);
      const settled = round2(adv.amountSettled + amount);
      const status = settled >= adv.amount ? "settled" : "paid";
      const changed = await tx
        .update(advances)
        .set({ amountSettled: settled, status })
        .where(and(eq(advances.id, adv.id), eq(advances.status, "paid"), eq(advances.amountSettled, adv.amountSettled)))
        .returning({ id: advances.id });
      if (changed.length !== 1) throw new UserError(CONFLICT_MESSAGE);
      await tx.insert(advanceSettlements).values({ advanceId: adv.id, claimId: claim.id, amount, recordedById: user.id });
      await audit(tx, user.id, "advance", adv.id, "settle", { amountSettled: adv.amountSettled, status: adv.status }, { amountSettled: settled, status, claimId: claim.id, claimNo: claim.claimNo, amount });
      await notify(tx, adv.claimantId, status === "settled" ? `Your advance of RM ${adv.amount.toFixed(2)} is fully settled (last RM ${amount.toFixed(2)} against ${claim.claimNo}).` : `RM ${amount.toFixed(2)} of your advance was settled against ${claim.claimNo}. RM ${(adv.amount - settled).toFixed(2)} is still outstanding.`, "/advances");
    });
    revalidatePath(back);
    revalidatePath("/advances");
  } catch (e) {
    redirect(errorUrl(back, e));
  }
  redirect(`${back}?done=Settlement+recorded`);
}

/** An administrator decides an advance for someone who has no line manager. */
export async function decideAdvanceAsAdmin(formData: FormData) {
  const user = await requireAdmin();
  try {
    const v = z
      .object({ advanceId: z.coerce.number().int().positive(), decision: z.enum(["approve", "reject"]) })
      .safeParse({ advanceId: formData.get("advanceId"), decision: formData.get("decision") });
    if (!v.success) throw new UserError("That request is not valid.");
    const comment = str(formData, "comment");
    if (v.data.decision === "reject" && !comment) throw new UserError("Please give a reason for rejecting this advance.");
    const db = await getDb();
    const [adv] = await db.select().from(advances).where(eq(advances.id, v.data.advanceId));
    if (!adv) throw new UserError("Advance not found.");
    const [claimant] = await db.select().from(users).where(eq(users.id, adv.claimantId));
    if (!claimant || claimant.reportsToId) throw new UserError("This person has a line manager, who decides their advances.");
    if (claimant.id === user.id) throw new UserError("You cannot decide your own advance.");
    if (adv.status !== "pending") throw new UserError("This advance has already been decided.");
    const status = v.data.decision === "approve" ? "approved" : "rejected";
    await inTx(db, async (tx) => {
      const changed = await tx
        .update(advances)
        .set({ status, approverId: user.id, approverComment: comment || null })
        .where(and(eq(advances.id, adv.id), eq(advances.status, "pending")))
        .returning({ id: advances.id });
      if (changed.length !== 1) throw new UserError(CONFLICT_MESSAGE);
      await audit(tx, user.id, "advance", adv.id, v.data.decision, { status: adv.status }, { status, comment, decidedByAdmin: true });
      await notify(tx, adv.claimantId, `Your advance of RM ${adv.amount.toFixed(2)} was ${status}${comment ? `: ${comment}` : "."}`, "/advances");
      if (status === "approved") {
        const fin = await tx.select().from(users).where(and(eq(users.isFinance, true), eq(users.active, true)));
        for (const f of fin) await notify(tx, f.id, `An advance of RM ${adv.amount.toFixed(2)} for ${claimant.name} is approved and ready to pay.`, "/finance/advances");
      }
    });
    revalidatePath(back);
    revalidatePath("/advances");
  } catch (e) {
    redirect(errorUrl(back, e));
  }
  redirect(`${back}?done=Advance+decision+saved`);
}
