import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { payrollRuns } from "@/db/schema";
import { requirePayroll } from "@/lib/auth";
import { fmtDate, today } from "@/lib/dates";
import { fmtTimestamp } from "@/lib/timestamps";
import { rm } from "@/lib/money";
import { parseId } from "@/lib/finance/common";
import { canManagePayrollRun, payrollRef, payrollTotal } from "@/lib/finance/payroll";
import { Badge, Card, CellText, Field, Input, Notice, PageHeader, Table, Td } from "@/components/ui";
import { ConfirmButton } from "../../admin/_components/ConfirmButton";
import { DownloadPayroll } from "../_components/DownloadPayroll";
import { cancelPayrollRun, voidPaidPayrollRun } from "../payroll-actions";

export default async function PaymentRunPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; done?: string }>;
}) {
  const user = await requirePayroll();
  const id = parseId((await params).id);
  if (!id) notFound();
  const db = await getDb();
  const [run] = await db.select().from(payrollRuns).where(eq(payrollRuns.id, id));
  if (!run || (!run.paidAt && !canManagePayrollRun(run, user))) notFound();
  const sp = await searchParams;
  const reference = payrollRef(id);
  const status = run.voidedAt ? run.paidAt ? "Reversed" : "Cancelled" : run.paidAt ? "Paid" : "Waiting for confirmation";
  return (
    <>
      <PageHeader title={reference} back={{ href: "/processing", label: "Back to claim payments" }}
        subtitle={`${run.items.length} selected ${run.items.length === 1 ? "claim" : "claims"} · ${rm(payrollTotal(run.items))} to pay`}
        meta={<Badge dot color={run.voidedAt ? "gray" : run.paidAt ? "green" : "amber"}>{status}</Badge>} />
      {sp.error ? <Notice tone="error">{sp.error}</Notice> : null}
      {sp.done ? <Notice tone="success">{sp.done}</Notice> : null}
      {run.voidedAt ? (
        <Notice tone="warn" title={status}>{run.voidReason} · {fmtTimestamp(run.voidedAt)}</Notice>
      ) : run.paidAt ? (
        <Notice tone="success" title={`Paid ${fmtDate(run.paymentDate)}`}>Reference {run.paymentRef} · recorded {fmtTimestamp(run.paidAt)}</Notice>
      ) : (
        <Notice tone="info">These claims are reserved for this run until you confirm payment or cancel the run.</Notice>
      )}
      <Card flush title="Claims in this run">
        <Table head={["Claim", "Employee", "Approved", "Advance offset", { label: "To pay", align: "right" }]} empty="No claims.">
          {run.items.map((item) => (
            <tr key={item.claimId}>
              <Td><CellText primary={item.claimNo} secondary={item.jobCode ?? "Staff benefit"} /></Td>
              <Td><CellText primary={item.staff} secondary={item.employeeNo ?? undefined} /></Td>
              <Td>{rm(item.approved)}</Td>
              <Td>{rm(item.advanceOffset)}</Td>
              <Td num>{rm(item.net)}</Td>
            </tr>
          ))}
        </Table>
      </Card>
      {!run.voidedAt && canManagePayrollRun(run, user) ? (
        <Card title="Payment list">
          <DownloadPayroll id={id} filename={`${reference}.csv`} today={today()} paid={!!run.paidAt} previouslyDownloaded={!!run.downloadedAt} />
        </Card>
      ) : null}
      {!run.voidedAt && canManagePayrollRun(run, user) && !run.paidAt ? (
        <Card title="Cancel this run" description="Release the selected claims back to the payment list.">
          <form action={cancelPayrollRun}>
            <input type="hidden" name="runId" value={id} />
            <ConfirmButton variant="danger-outline" message="Cancel this run and release its claims?">Cancel run</ConfirmButton>
          </form>
        </Card>
      ) : null}
      {user.isAdmin && run.paidAt && !run.voidedAt ? (
        <Card title="Reverse payment record" description="Use this for a payment recorded by mistake. Claims go back to waiting for payment.">
          <form action={voidPaidPayrollRun} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="runId" value={id} />
            <Field label="Reason" required><Input name="reason" maxLength={500} required /></Field>
            <ConfirmButton variant="danger-outline" message="Reverse this payment record for every claim in the run?">Reverse payment record</ConfirmButton>
          </form>
        </Card>
      ) : null}
    </>
  );
}
