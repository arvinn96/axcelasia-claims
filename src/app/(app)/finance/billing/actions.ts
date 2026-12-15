"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { billingAllocations, billingEntries, claimLines, jobCodeMembers, jobCodes } from "@/db/schema";
import { requireFinance } from "@/lib/auth";
import { audit, notify } from "@/lib/audit";
import { emitEvent } from "@/lib/events";
import { today } from "@/lib/dates";
import { round2 } from "@/lib/money";
import { computeBillable } from "@/lib/finance/billing";
import { netInvoiceAmount } from "@/lib/finance/billing-net";
import { invoiceProposal } from "@/lib/finance/invoice-proposal";
import { CONFLICT_MESSAGE, DIFFERENCE_REASONS, MAX_AMOUNT, UserError, errorUrl, inTx, isRealDate, parseId } from "@/lib/finance/common";

const COVERED_REASON = "Covered by fee already billed";

const amount = (label: string) =>
  z.coerce.number({ message: `${label} must be a number.` }).finite(`${label} must be a number.`).min(0, `${label} cannot be negative.`).max(MAX_AMOUNT, `${label} is too large.`);

const schema = z.object({
  invoiceNo: z.string().trim().min(1, "Invoice number is required.").max(100, "Invoice number is too long."),
  invoiceDate: z.string().refine(isRealDate, "Invoice date must be a real date."),
  grossAmount: amount("Gross billing amount"),
  notRecoverable: amount("Not recoverable amount"),
  differenceReason: z.string().trim().optional(),
  notes: z.string().trim().max(2000, "Notes are too long.").optional(),
});

export async function recordBilling(formData: FormData) {
  const user = await requireFinance();
  const jobId = parseId(formData.get("jobId"));
  const back = `/finance/billing/new?job=${jobId ?? ""}`;
  try {
    if (!jobId) throw new UserError("That job code does not exist.");
    const covered = formData.get("mode") === "covered";
    const parsed = schema.safeParse(
      covered
        ? {
            invoiceNo: "Covered by fee",
            invoiceDate: today(),
            grossAmount: 0,
            notRecoverable: 0,
            differenceReason: "",
            notes: formData.get("notes") ?? "",
          }
        : {
            invoiceNo: formData.get("invoiceNo"),
            invoiceDate: formData.get("invoiceDate"),
            grossAmount: formData.get("grossAmount") || 0,
            notRecoverable: formData.get("notRecoverable") || 0,
            differenceReason: formData.get("differenceReason") ?? "",
            notes: formData.get("notes") ?? "",
          },
    );
    if (!parsed.success) throw new UserError(parsed.error.issues[0].message);
    const v = parsed.data;
    const db = await getDb();
    const [job] = await db.select().from(jobCodes).where(eq(jobCodes.id, jobId));
    if (!job) throw new UserError("That job code does not exist.");
    const wanted = [...new Set(formData.getAll("line").map((x) => parseId(typeof x === "string" ? x : "")).filter((n): n is number => n !== null))];
    if (covered && !wanted.length) throw new UserError("Select the lines that are covered by the fee already billed.");

    const entryId = await inTx(db, async (tx) => {
      // Everything that depends on current state is computed inside the transaction.
      const [lockedJob] = await tx.select({ id: jobCodes.id }).from(jobCodes).where(eq(jobCodes.id, jobId)).for("update");
      if (!lockedJob) throw new UserError("That job code does not exist.");
      const b = await computeBillable(tx, jobId);
      const ready = new Map(b.readyLines.map((l) => [l.id, l]));
      if (wanted.some((id) => !ready.has(id))) throw new UserError("One of the selected lines is no longer ready to bill. Please reload the page.");
      const selected = wanted.map((id) => ready.get(id)!);
      const proposed = invoiceProposal(b.basis, b.stillToBill, selected);
      const gross = round2(v.grossAmount);
      const notRec = round2(v.notRecoverable);
      const billed = netInvoiceAmount(gross, notRec);
      if (billed === null) throw new UserError("Not recoverable cannot exceed the gross billing amount.");
      let reason = v.differenceReason || null;
      if (covered) {
        reason = COVERED_REASON;
      } else {
        if (round2(gross - proposed) !== 0 && !reason) throw new UserError("Please give a reason for changing the gross amount from the proposal.");
        if (reason && !(DIFFERENCE_REASONS as readonly string[]).includes(reason)) throw new UserError("Unknown difference reason.");
        if (billed === 0 && notRec === 0) throw new UserError("Enter an amount billed or an amount that cannot be recovered.");
      }
      const [e] = await tx
        .insert(billingEntries)
        .values({
          jobCodeId: jobId,
          invoiceNo: v.invoiceNo,
          invoiceDate: v.invoiceDate,
          proposedAmount: covered ? 0 : proposed,
          amountBilled: billed,
          notRecoverableAmount: notRec,
          differenceReason: reason,
          notes: v.notes || null,
          recordedById: user.id,
        })
        .returning();
      // Spread the billed amount over the lines in proportion to their approved cost.
      const cost = selected.reduce((a, l) => a + l.amountApproved, 0);
      let left = billed;
      for (let i = 0; i < selected.length; i++) {
        const l = selected[i];
        const share = i === selected.length - 1 ? left : round2(cost > 0 ? (billed * l.amountApproved) / cost : billed / selected.length);
        left = round2(left - share);
        await tx.insert(billingAllocations).values({ billingEntryId: e.id, claimLineId: l.id, amount: share });
      }
      if (selected.length) {
        const moved = await tx
          .update(claimLines)
          .set({ billingStatus: billed === 0 && notRec > 0 ? "not_recoverable" : "billed" })
          .where(and(inArray(claimLines.id, selected.map((l) => l.id)), eq(claimLines.billingStatus, "ready")))
          .returning({ id: claimLines.id });
        if (moved.length !== selected.length) throw new UserError(CONFLICT_MESSAGE);
      }
      await audit(tx, user.id, "billing_entry", e.id, "create", undefined, { ...e, grossAmount: gross, lineIds: selected.map((l) => l.id), coveredByFee: covered });
      await emitEvent(tx, { type: "billing.recorded", entity: "billing_entry", entityId: e.id, actorId: user.id, payload: { jobCode: job.code, invoiceNo: v.invoiceNo, grossAmount: gross, notRecoverableAmount: notRec, amountBilled: billed, coveredByFee: covered } });
      if (!covered) {
        const leads = await tx.select().from(jobCodeMembers).where(and(eq(jobCodeMembers.jobCodeId, jobId), eq(jobCodeMembers.role, "lead")));
        for (const l of leads) await notify(tx, l.userId, `Invoice ${v.invoiceNo} recorded for ${job.code}: RM ${billed.toFixed(2)} billed.`, `/finance/recovery/${jobId}`);
      }
      return e.id;
    });
    revalidatePath("/finance");
    revalidatePath("/finance/billing");
    revalidatePath("/finance/recovery");
    revalidatePath(`/finance/recovery/${jobId}`);
    redirect(`/finance/billing?saved=${entryId}`);
  } catch (e) {
    redirect(errorUrl(back, e));
  }
}
