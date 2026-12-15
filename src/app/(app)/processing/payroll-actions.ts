"use server";

import { and, eq, inArray, isNull } from "drizzle-orm";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { approvals, claims, payrollRuns } from "@/db/schema";
import { getDb } from "@/db";
import { requireAdmin, requirePayroll } from "@/lib/auth";
import { audit, notify } from "@/lib/audit";
import { emitEvent } from "@/lib/events";
import { today, nowTimestamp } from "@/lib/dates";
import { isRealDate, errorUrl, inTx, parseId, str, UserError } from "@/lib/finance/common";
import { canManagePayrollRun, payrollDay, payrollIds, payrollItems, payrollPeriod, payrollRef } from "@/lib/finance/payroll";
import { rm } from "@/lib/money";

const back = "/processing";

function refresh(id: number) {
  for (const path of [back, `${back}/${id}`, "/finance/gl-export", "/", "/claims", "/finance/advances"]) revalidatePath(path);
  revalidatePath("/claims/[id]", "page");
}

export async function preparePayrollRun(fd: FormData) {
  const user = await requirePayroll();
  let id: number;
  let returnTo = back;
  try {
    const period = payrollPeriod(fd.get("from"), fd.get("to"));
    const params = new URLSearchParams();
    if (period.start) params.set("from", period.start);
    if (period.end) params.set("to", period.end);
    if (params.size) returnTo += `?${params}`;
    const ids = payrollIds(fd.getAll("claim"));
    id = await inTx(await getDb(), async (tx) => {
      const items = await payrollItems(tx, period, { ids, lock: true });
      if (items.length !== ids.length) throw new UserError("Some claims are no longer available in this period. Refresh and select them again.");
      const [run] = await tx.insert(payrollRuns).values({
        createdById: user.id, createdAt: nowTimestamp(), periodStart: period.start, periodEnd: period.end, items,
      }).returning();
      const reserved = await tx.update(claims).set({ payrollRunId: run.id })
        .where(and(inArray(claims.id, ids), eq(claims.status, "approved"), isNull(claims.payrollRunId)))
        .returning({ id: claims.id });
      if (reserved.length !== ids.length) throw new UserError("Some claims just moved to a different payment run. Refresh and try again.");
      await audit(tx, user.id, "payroll_run", run.id, "prepare", undefined, { claims: ids, period });
      return run.id;
    });
    refresh(id);
  } catch (err) {
    redirect(errorUrl(returnTo, err));
  }
  redirect(`${back}/${id}`);
}

export async function confirmPayrollRun(fd: FormData) {
  const user = await requirePayroll();
  const id = parseId(fd.get("runId"));
  if (!id) redirect(back);
  const path = `${back}/${id}`;
  try {
    const paymentDate = str(fd, "paymentDate");
    const paymentRef = str(fd, "paymentRef");
    if (!isRealDate(paymentDate) || paymentDate > today()) throw new UserError("Enter a payment date on or before today.");
    if (paymentRef.length > 100) throw new UserError("The payment reference is too long.");
    await inTx(await getDb(), async (tx) => {
      const [run] = await tx.select().from(payrollRuns).where(eq(payrollRuns.id, id)).for("update");
      if (!run || !canManagePayrollRun(run, user)) throw new UserError("Payment run not found.");
      if (run.paidAt || run.voidedAt) throw new UserError("This payment run has already been closed.");
      if (!run.downloadedAt) throw new UserError("Download the payment list before confirming payment.");
      if (run.items.some((item) => item.approvedAt && payrollDay(item.approvedAt) > paymentDate)) {
        throw new UserError("The payment date cannot be before a claim was approved.");
      }

      const changedAt = nowTimestamp();
      const ref = paymentRef || payrollRef(run.id);
      for (const item of [...run.items].sort((a, b) => a.claimId - b.claimId)) {
        const changed = await tx.update(claims)
          .set({ status: "processed", processedAt: paymentDate, paymentRef: ref, processedById: user.id, updatedAt: changedAt })
          .where(and(eq(claims.id, item.claimId), eq(claims.payrollRunId, id), eq(claims.status, "approved"), eq(claims.totalApproved, item.approved)))
          .returning({ id: claims.id });
        if (changed.length !== 1) throw new UserError("A claim in this run has changed. Cancel the run and review the current claims.");
        await tx.insert(approvals).values({ claimId: item.claimId, actorId: user.id, action: "processed", createdAt: changedAt, comment: `Paid ${paymentDate}, ref ${ref}` });
        await audit(tx, user.id, "claim", item.claimId, "processed", { status: "approved" }, { status: "processed", paymentDate, paymentRef: ref, payrollRunId: id, amountPaid: item.net });
        await emitEvent(tx, { type: "claim.processed", entity: "claim", entityId: item.claimId, actorId: user.id, payload: { claimNo: item.claimNo, paymentDate, paymentRef: ref, payrollRunId: id, amountPaid: item.net } });
        await notify(tx, item.claimantId, `Your claim ${item.claimNo} was settled. Payment ${rm(item.net)}, reference ${ref}.`, `/claims/${item.claimId}`);
      }
      await tx.update(payrollRuns).set({ paidAt: changedAt, paidById: user.id, paymentDate, paymentRef: ref }).where(eq(payrollRuns.id, id));
      await audit(tx, user.id, "payroll_run", id, "paid", undefined, { paymentDate, paymentRef: ref });
    });
    refresh(id);
  } catch (err) {
    redirect(errorUrl(path, err));
  }
  redirect(`${path}?done=Payment+recorded`);
}

export async function cancelPayrollRun(fd: FormData) {
  const user = await requirePayroll();
  const id = parseId(fd.get("runId"));
  if (!id) redirect(back);
  const path = `${back}/${id}`;
  try {
    await inTx(await getDb(), async (tx) => {
      const [run] = await tx.select().from(payrollRuns).where(eq(payrollRuns.id, id)).for("update");
      if (!run || !canManagePayrollRun(run, user)) throw new UserError("Payment run not found.");
      if (run.paidAt || run.voidedAt) throw new UserError("This payment run has already been closed.");
      await tx.update(claims).set({ payrollRunId: null }).where(eq(claims.payrollRunId, id));
      await tx.update(payrollRuns).set({ voidedAt: nowTimestamp(), voidedOn: today(), voidedById: user.id, voidReason: "Cancelled before payment" }).where(eq(payrollRuns.id, id));
      await audit(tx, user.id, "payroll_run", id, "cancel");
    });
    refresh(id);
  } catch (err) {
    redirect(errorUrl(path, err));
  }
  redirect(`${path}?done=Run+cancelled`);
}

export async function voidPaidPayrollRun(fd: FormData) {
  const user = await requireAdmin();
  const id = parseId(fd.get("runId"));
  if (!id) redirect(back);
  const path = `${back}/${id}`;
  try {
    const reason = str(fd, "reason");
    if (!reason || reason.length > 500) throw new UserError("Enter a reason of up to 500 characters.");
    await inTx(await getDb(), async (tx) => {
      const [run] = await tx.select().from(payrollRuns).where(eq(payrollRuns.id, id)).for("update");
      if (!run?.paidAt || run.voidedAt) throw new UserError("Only a paid run can be reversed.");
      const changed = await tx.update(claims)
        .set({ payrollRunId: null, status: "approved", processedAt: null, processedById: null, paymentRef: null, updatedAt: nowTimestamp() })
        .where(and(eq(claims.payrollRunId, id), eq(claims.status, "processed"))).returning({ id: claims.id });
      if (changed.length !== run.items.length) throw new UserError("The claims in this run no longer match its payment record.");
      for (const item of run.items) {
        await tx.insert(approvals).values({ claimId: item.claimId, actorId: user.id, action: "unprocess", comment: reason, createdAt: nowTimestamp() });
        await audit(tx, user.id, "claim", item.claimId, "unprocess", { status: "processed" }, { status: "approved", payrollRunId: id, reason });
        await notify(tx, item.claimantId, `The payment record for ${item.claimNo} was reversed. It is waiting for payment again.`, `/claims/${item.claimId}`);
      }
      await tx.update(payrollRuns).set({ voidedAt: nowTimestamp(), voidedOn: today(), voidedById: user.id, voidReason: reason }).where(eq(payrollRuns.id, id));
      await audit(tx, user.id, "payroll_run", id, "void", undefined, { reason, reversalRequired: !!run.exportBatchId });
    });
    refresh(id);
  } catch (err) {
    redirect(errorUrl(path, err));
  }
  redirect(`${path}?done=Payment+record+reversed`);
}
