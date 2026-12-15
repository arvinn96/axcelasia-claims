"use server";

import { and, eq, inArray, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { claimLines, claims, exportBatches, glAccounts } from "@/db/schema";
import { requireFinance } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { emitEvent } from "@/lib/events";
import { reversalRows } from "@/lib/finance/reversal";
import { events } from "@/db/schema";
import { round2 } from "@/lib/money";
import { nextBatchNo } from "@/lib/numbering";
import { deleteStored, readStored, writeStored } from "@/lib/storage";
import { writeExportFile } from "@/lib/finance/export-file";
import { getSetting } from "@/lib/settings";
import { toCsv } from "@/lib/finance/csv";
import { glCandidates } from "@/lib/finance/gl";
import { UserError, errorUrl, inTx, isRealDate } from "@/lib/finance/common";

function isUniqueViolation(e: unknown): boolean {
  let x: unknown = e;
  for (let i = 0; i < 4 && x; i++) {
    if ((x as { code?: string }).code === "23505") return true;
    x = (x as { cause?: unknown }).cause;
  }
  return false;
}

export async function createExport(formData: FormData) {
  const user = await requireFinance();
  const back = "/finance/gl-export";
  let batchId = 0;
  try {
    const rawDate = formData.get("postingDate");
    const postingDate = typeof rawDate === "string" ? rawDate.trim() : "";
    if (!isRealDate(postingDate)) throw new UserError("Posting date must be a real date.");
    const db = await getDb();
    const payableCode = String(await getSetting(db, "payable_gl_code"));
    const [payable] = await db.select().from(glAccounts).where(eq(glAccounts.code, payableCode));
    if (!payable || !payable.active)
      throw new UserError(`The staff claims payable GL account (${payableCode}) is missing or inactive. Ask an administrator to fix it in Categories and GL, or change the setting, before exporting.`);

    const orphans: Array<{ batchNo: string; movedTo: string }> = [];
    for (let attempt = 0; ; attempt++) {
      try {
        batchId = await inTx(db, async (tx) => {
          const batchNo = await nextBatchNo(tx, Number(postingDate.slice(0, 4)));
          const filePath = `exports/${batchNo}.csv`;
          // Reversals finance asked for: a line that is still approved goes out again at its corrected amount.
          const queued = (await reversalRows(tx)).filter((r) => r.queued);
          for (const r of queued) {
            const [row] = await tx.select({ l: claimLines, c: claims }).from(claimLines).innerJoin(claims, eq(claims.id, claimLines.claimId)).where(eq(claimLines.id, r.lineId));
            if (row && (row.c.status === "approved" || row.c.status === "processed") && row.l.lineStatus === "approved" && (row.l.amountApproved ?? 0) > 0)
              await tx.update(claimLines).set({ exportBatchId: null }).where(eq(claimLines.id, r.lineId));
          }
          const { ok } = await glCandidates(tx);
          if (!ok.length && !queued.length) throw new UserError("There are no lines ready to export.");
          const [batch] = await tx.insert(exportBatches).values({ batchNo, postingDate, lineCount: 0, total: 0, exportedById: user.id }).returning();
          // Stamp only lines nobody else has exported in the meantime: a line is never exported twice.
          const stamped = await tx
            .update(claimLines)
            .set({ exportBatchId: batch.id })
            .where(and(inArray(claimLines.id, ok.map((l) => l.lineId)), isNull(claimLines.exportBatchId)))
            .returning({ id: claimLines.id });
          const done = new Set(stamped.map((s) => s.id));
          const lines = ok.filter((l) => done.has(l.lineId));
          if (!lines.length && !queued.length) throw new UserError("Those lines were exported by someone else a moment ago.");
          const originals = round2(lines.reduce((a, l) => a + l.amount, 0));
          const reversals = round2(queued.reduce((a, r) => a + r.amount, 0)); // negative
          const total = round2(originals + reversals);
          const rows: Array<Array<string | number | null>> = [["Journal date", "Reference", "GL account", "Description", "Debit (RM)", "Credit (RM)", "Project / cost centre", "Staff"]];
          for (const l of lines)
            rows.push([postingDate, l.claimNo, l.glCode, `${l.category}${l.description ? " - " + l.description : ""}`, l.amount.toFixed(2), "", l.jobCode ?? "", l.staff]);
          for (const r of queued) rows.push([postingDate, r.ref, r.glCode, r.reason, "", (-r.amount).toFixed(2), "", ""]);
          // Balanced: the payable account takes the net (credit when positive, debit when the reversals outweigh the new lines).
          rows.push([postingDate, batchNo, payable.code, `Staff claims payable - ${batchNo}`, total < 0 ? (-total).toFixed(2) : "", total >= 0 ? total.toFixed(2) : "", "", ""]);
          // The batch row above already holds the number (its unique batch_no makes a concurrent export wait and then retry),
          // so a file at this path belongs to no known batch: keep it aside rather than overwrite it or fail.
          const { movedTo } = await writeExportFile({ read: readStored, write: writeStored, remove: deleteStored }, filePath, "\ufeff" + toCsv(rows));
          if (movedTo) orphans.push({ batchNo, movedTo });
          const path = filePath;
          await tx.update(exportBatches).set({ lineCount: lines.length + queued.length, total, filePath: path }).where(eq(exportBatches.id, batch.id));
          const posted = [
            ...lines.map((l) => ({ lineId: l.lineId, amount: l.amount, kind: "original", ref: l.claimNo, glAccountId: l.glAccountId })),
            ...queued.map((r) => ({ lineId: r.lineId, amount: r.amount, kind: "reversal", ref: r.ref, glAccountId: r.glAccountId })),
          ];
          await audit(tx, user.id, "export_batch", batch.id, "create", undefined, { batchNo, postingDate, lineCount: lines.length, reversalCount: queued.length, total });
          await emitEvent(tx, { type: "gl.exported", entity: "export_batch", entityId: batch.id, actorId: user.id, payload: { batchNo, postingDate, total, lines: posted } });
          return batch.id;
        });
        break;
      } catch (e) {
        if (!isUniqueViolation(e)) throw e;
        if (attempt >= 4) throw new UserError("Could not allocate a batch number; please try again.");
      }
    }
    for (const o of orphans) await audit(db, user.id, "export_batch", batchId, "orphan_file_moved_aside", undefined, { batchNo: o.batchNo, keptAs: o.movedTo, note: "A file already existed for this batch number but the database had no such batch." });
    revalidatePath(back);
  } catch (e) {
    redirect(errorUrl(back, e));
  }
  redirect(`${back}?exported=${batchId}`);
}

/** B14: ask for reversal lines in the next journal for lines whose export is no longer right. */
export async function queueReversals(formData: FormData) {
  const user = await requireFinance();
  const back = "/finance/gl-export";
  let n = 0;
  try {
    const wanted = formData.getAll("lineId").map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0);
    const db = await getDb();
    const rows = (await reversalRows(db)).filter((r) => !r.queued && (formData.get("all") === "1" || wanted.includes(r.lineId)));
    if (!rows.length) throw new UserError("Nothing to reverse.");
    await inTx(db, async (tx) => {
      for (const r of rows) {
        await tx.insert(events).values({ type: "gl.reversal_queued", entity: "claim_line", entityId: r.lineId, actorId: user.id, payload: { amount: r.amount, ref: r.ref, reason: r.reason } });
        await audit(tx, user.id, "claim_line", r.lineId, "gl_reversal_queued", undefined, { ref: r.ref, amount: r.amount, reason: r.reason });
      }
    });
    n = rows.length;
    revalidatePath(back);
  } catch (e) {
    redirect(errorUrl(back, e));
  }
  redirect(`${back}?queued=${n}`);
}
