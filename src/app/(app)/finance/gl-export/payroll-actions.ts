"use server";

import { and, eq, gt, inArray, isNull } from "drizzle-orm";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { claimLines, exportBatches, glAccounts, payrollRuns, settings } from "@/db/schema";
import { requireFinance } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { emitEvent } from "@/lib/events";
import { today } from "@/lib/dates";
import { getSetting } from "@/lib/settings";
import { deleteStored, readStored, writeStored } from "@/lib/storage";
import { BOM } from "@/lib/finance/csv";
import { writeExportFile } from "@/lib/finance/export-file";
import { errorUrl, inTx, parseId, UserError } from "@/lib/finance/common";
import { payrollTotal } from "@/lib/finance/payroll";
import { payrollClearingAccount, payrollClearingKey, payrollJournal } from "@/lib/finance/payroll-gl";

const back = "/finance/gl-export?tab=payroll";

export async function savePayrollClearingAccount(fd: FormData) {
  const user = await requireFinance();
  try {
    const accountId = parseId(fd.get("accountId"));
    if (!accountId) throw new UserError("Choose a payment clearing account.");
    const db = await getDb();
    await inTx(db, async (tx) => {
      const existing = await payrollClearingAccount(tx);
      const [account] = await tx.select().from(glAccounts).where(eq(glAccounts.id, accountId));
      const payable = String(await getSetting(tx, "payable_gl_code"));
      if (!account?.active || account.code === payable) throw new UserError("Choose an active bank or payroll clearing account different from staff claims payable.");
      await tx.insert(settings).values({
        key: payrollClearingKey, value: account.id, level: "firm", effectiveFrom: today(),
        changedById: user.id, reason: "Payment journal configuration",
      });
      await audit(tx, user.id, "setting", null, "set", existing ? { code: existing.code } : undefined, { key: payrollClearingKey, code: account.code });
    });
    revalidatePath("/finance/gl-export");
  } catch (error) {
    redirect(errorUrl(back, error));
  }
  redirect(back + "&configured=1");
}

export async function exportPayrollJournal(fd: FormData) {
  const user = await requireFinance();
  const id = parseId(fd.get("runId"));
  if (!id) redirect(back);
  const reverse = fd.get("reversal") === "yes";
  let batchId: number;
  try {
    batchId = await inTx(await getDb(), async (tx) => {
      const [run] = await tx.select().from(payrollRuns).where(eq(payrollRuns.id, id)).for("update");
      if (!run?.paidAt || !run.paymentDate) throw new UserError("Payment for this run has not been confirmed.");
      const existing = reverse ? run.reversalBatchId : run.exportBatchId;
      if (existing) return existing;
      if (reverse ? !run.voidedAt || !run.exportBatchId || !run.voidedOn : !!run.voidedAt) {
        throw new UserError("This run is no longer ready for the requested journal.");
      }
      if (payrollTotal(run.items) <= 0) throw new UserError("There was no cash payment to export.");
      const postingDate = reverse ? run.voidedOn! : run.paymentDate;
      let payable = run.payableCode;
      let clearing = run.clearingCode;
      if (!reverse) {
        const [unposted] = await tx.select({ id: claimLines.id }).from(claimLines)
          .where(and(inArray(claimLines.claimId, run.items.map((item) => item.claimId)), eq(claimLines.lineStatus, "approved"),
            gt(claimLines.amountApproved, 0), isNull(claimLines.exportBatchId))).limit(1);
        if (unposted) throw new UserError("Export the approved expense journal for these claims before exporting their payment.");
        const payableSetting = String(await getSetting(tx, "payable_gl_code"));
        const [payableAccount] = await tx.select().from(glAccounts).where(eq(glAccounts.code, payableSetting));
        const clearingAccount = await payrollClearingAccount(tx);
        if (!payableAccount?.active) throw new UserError("The staff claims payable account is missing or inactive.");
        if (!clearingAccount?.active || clearingAccount.code === payableAccount.code) throw new UserError("Set an active, separate payment clearing account before exporting.");
        payable = payableAccount.code;
        clearing = clearingAccount.code;
      }
      if (!payable || !clearing) throw new UserError("The original journal accounts were not found.");
      const batchNo = `PAYGL-${id}${reverse ? "-R" : ""}`;
      const path = `exports/${batchNo}.csv`;
      const journal = payrollJournal(run, postingDate, payable, clearing, reverse);
      const [batch] = await tx.insert(exportBatches).values({
        batchNo, postingDate, lineCount: journal.lineCount, total: journal.total, filePath: path, exportedById: user.id,
      }).returning();
      const { movedTo } = await writeExportFile({ read: readStored, write: writeStored, remove: deleteStored }, path, BOM + journal.csv);
      await tx.update(payrollRuns).set(reverse ? { reversalBatchId: batch.id } : { exportBatchId: batch.id, payableCode: payable, clearingCode: clearing })
        .where(eq(payrollRuns.id, run.id));
      const details = { runId: id, postingDate, batchNo, payable, clearing, amount: journal.total, reverse, ...(movedTo ? { orphanFile: movedTo } : {}) };
      await audit(tx, user.id, "payroll_run", id, reverse ? "export_reversal" : "export_payment", undefined, details);
      await emitEvent(tx, { type: "payroll.gl_exported", entity: "export_batch", entityId: batch.id, actorId: user.id, payload: details });
      return batch.id;
    });
    revalidatePath("/finance/gl-export");
  } catch (error) {
    redirect(errorUrl(back, error));
  }
  redirect(back + `&exported=${batchId}`);
}
