import { and, desc, eq, lte } from "drizzle-orm";
import type { DB } from "@/db";
import { glAccounts, settings, type PayrollRun } from "@/db/schema";
import { today } from "@/lib/dates";
import { payrollRef, payrollTotal } from "./payroll";
import { toCsv } from "./csv";

export const payrollClearingKey = "payroll_clearing_gl_account_id";

export async function payrollClearingAccount(db: DB) {
  const [setting] = await db.select({ value: settings.value }).from(settings)
    .where(and(eq(settings.key, payrollClearingKey), eq(settings.level, "firm"), lte(settings.effectiveFrom, today())))
    .orderBy(desc(settings.effectiveFrom), desc(settings.id)).limit(1);
  const id = Number(setting?.value);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const [account] = await db.select().from(glAccounts).where(eq(glAccounts.id, id));
  return account ?? null;
}

export function payrollJournal(run: PayrollRun, postingDate: string, payable: string, clearing: string, reverse: boolean) {
  const paid = run.items.filter((item) => item.net > 0);
  const total = payrollTotal(paid);
  const reference = run.paymentRef ?? payrollRef(run.id);
  const memo = reverse ? "Payment reversal" : "Staff reimbursement";
  const rows: Array<Array<string | number | null>> = [
    ["Journal date", "Reference", "GL account", "Description", "Debit (RM)", "Credit (RM)", "Project / cost centre", "Staff"],
  ];
  for (const item of paid) {
    const amount = item.net.toFixed(2);
    rows.push([postingDate, reference, payable, `${memo} ${item.claimNo}`, reverse ? "" : amount, reverse ? amount : "", item.jobCode, item.staff]);
  }
  rows.push([postingDate, reference, clearing, `${memo} ${payrollRef(run.id)}`, reverse ? total.toFixed(2) : "", reverse ? "" : total.toFixed(2), null, null]);
  return { csv: toCsv(rows), total: reverse ? -total : total, lineCount: rows.length - 1 };
}
