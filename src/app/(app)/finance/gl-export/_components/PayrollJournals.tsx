import { and, asc, desc, eq, isNotNull, isNull, or } from "drizzle-orm";
import { Download } from "lucide-react";
import { getDb } from "@/db";
import { glAccounts, payrollRuns } from "@/db/schema";
import { fmtDate } from "@/lib/dates";
import { rm } from "@/lib/money";
import { payrollRef, payrollTotal } from "@/lib/finance/payroll";
import { payrollClearingAccount } from "@/lib/finance/payroll-gl";
import { getSetting } from "@/lib/settings";
import { Button, Card, Field, Notice, Select, Table, Td } from "@/components/ui";
import { exportPayrollJournal, savePayrollClearingAccount } from "../payroll-actions";

export async function PayrollJournals({ configured }: { configured: boolean }) {
  const db = await getDb();
  const [accounts, clearing, payable, runs] = await Promise.all([
    db.select().from(glAccounts).where(eq(glAccounts.active, true)).orderBy(asc(glAccounts.code)),
    payrollClearingAccount(db),
    getSetting(db, "payable_gl_code"),
    db.select().from(payrollRuns).where(and(isNotNull(payrollRuns.paidAt), or(
      and(isNull(payrollRuns.voidedAt), isNull(payrollRuns.exportBatchId)),
      and(isNotNull(payrollRuns.voidedAt), isNotNull(payrollRuns.exportBatchId), isNull(payrollRuns.reversalBatchId)),
    ))).orderBy(desc(payrollRuns.id)),
  ]);
  const choices = accounts.filter((account) => account.code !== String(payable));
  const pending = runs.filter((run) => payrollTotal(run.items) > 0);
  return (
    <>
      {configured ? <Notice tone="success">Payment clearing account saved.</Notice> : null}
      <Card title="Payment clearing account" description="The payment journal clears staff claims payable against this bank or payroll clearing account.">
        <form action={savePayrollClearingAccount} className="flex flex-wrap items-end gap-3">
          <Field label="Bank or payroll clearing account" required className="min-w-56">
            <Select name="accountId" required defaultValue={clearing?.active ? clearing.id : ""}>
              <option value="" disabled>Choose an active GL account</option>
              {choices.map((account) => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}
            </Select>
          </Field>
          <Button type="submit" variant="secondary">Save account</Button>
        </form>
      </Card>
      <Card title="Payment journals" flush description="Export the approved expenses first. Each confirmed run has its own journal dated on the day of payment.">
        <Table head={["Payment run", "Journal", "Posting date", { label: "Amount", align: "right" }, ""]} empty="No payment journals are waiting to be exported.">
          {pending.map((run) => (
            <tr key={run.id}>
              <Td>{payrollRef(run.id)}</Td>
              <Td>{run.voidedAt ? "Payment reversal" : "Payment"}</Td>
              <Td>{fmtDate(run.voidedAt ? run.voidedOn : run.paymentDate)}</Td>
              <Td num>{rm(payrollTotal(run.items) * (run.voidedAt ? -1 : 1))}</Td>
              <Td className="w-px text-right">
                <form action={exportPayrollJournal}>
                  <input type="hidden" name="runId" value={run.id} />
                  <input type="hidden" name="reversal" value={run.voidedAt ? "yes" : "no"} />
                  <Button type="submit" size="sm" variant="secondary" icon={Download} disabled={!run.voidedAt && !clearing?.active}>Create journal</Button>
                </form>
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
