import { and, desc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { CircleCheckBig, Undo2 } from "lucide-react";
import { getDb } from "@/db";
import { approvals, claims, payrollRuns } from "@/db/schema";
import { requirePayroll } from "@/lib/auth";
import { fmtDate, today } from "@/lib/dates";
import { fmtTimestamp } from "@/lib/timestamps";
import { rm } from "@/lib/money";
import { userNames } from "@/lib/finance/common";
import { daysSince } from "@/lib/finance/display";
import { payrollItems, payrollPeriod, payrollRef, payrollTotal, type PayrollPeriod } from "@/lib/finance/payroll";
import { DateInput } from "@/components/DateInput";
import { Badge, Button, Card, CellText, EmptyState, Field, Input, LinkButton, Notice, PageHeader, Table, Tabs, Td } from "@/components/ui";
import { ApprovedTable } from "./_components/ApprovedTable";
import { undoProcessed } from "./actions";
import { preparePayrollRun } from "./payroll-actions";

export default async function Processing({ searchParams }: {
  searchParams: Promise<{ error?: string; done?: string; tab?: string; from?: string; to?: string }>;
}) {
  const user = await requirePayroll();
  const sp = await searchParams;
  const db = await getDb();
  const t = today();
  const tab = sp.tab === "history" || sp.tab === "paid" ? "history" : "waiting";
  let period: PayrollPeriod = { start: null, end: null };
  let periodError: string | null = null;
  try {
    period = payrollPeriod(sp.from, sp.to);
  } catch (error) {
    periodError = error instanceof Error ? error.message : "Enter a valid approval period.";
  }
  const available = tab === "waiting" && !periodError ? await payrollItems(db, period) : [];
  const runs = await db.select().from(payrollRuns)
    .where(user.isAdmin ? undefined : or(eq(payrollRuns.createdById, user.id), isNotNull(payrollRuns.paidAt)))
    .orderBy(desc(payrollRuns.id)).limit(100);
  const open = runs.filter((run) => !run.voidedAt && !run.paidAt);
  const processed = tab === "history"
    ? await db.select().from(claims).where(and(eq(claims.status, "processed"), isNull(claims.payrollRunId)))
      .orderBy(desc(claims.processedAt), desc(claims.id)).limit(50) : [];
  const names = processed.length ? await userNames(db) : new Map<number, string>();
  const paymentRecords = processed.length ? await db.selectDistinctOn([approvals.claimId], { claimId: approvals.claimId, at: approvals.createdAt })
    .from(approvals).where(and(inArray(approvals.claimId, processed.map((c) => c.id)), eq(approvals.action, "processed")))
    .orderBy(approvals.claimId, desc(approvals.createdAt), desc(approvals.id)) : [];
  const recordedAt = new Map(paymentRecords.map((record) => [record.claimId, record.at]));

  return (
    <div>
      <PageHeader title="Claim payments" subtitle="Select approved claims, download a payment list and record the payment date." />
      {sp.error || periodError ? <Notice tone="error">{sp.error ?? periodError}</Notice> : null}
      {sp.done ? <Notice tone="success">{sp.done}</Notice> : null}
      <Tabs active={tab} items={[
        { key: "waiting", label: "Waiting for payment", href: "/processing" },
        { key: "history", label: "Payment history", href: "/processing?tab=history" },
      ]} />
      {tab === "waiting" ? (
        <>
          <Card title="Approval period">
            <form action="/processing" className="flex flex-wrap items-end gap-3">
              <Field label="Approved from"><DateInput name="from" defaultValue={period.start} /></Field>
              <Field label="Approved through"><DateInput name="to" defaultValue={period.end} min={period.start ?? undefined} /></Field>
              <Button type="submit" variant="secondary">Filter claims</Button>
              {sp.from || sp.to ? <LinkButton href="/processing" variant="ghost">Clear filter</LinkButton> : null}
            </form>
          </Card>
          {open.length ? <RunList title="Runs to confirm" rows={open} /> : null}
          <form action={preparePayrollRun}>
            <input type="hidden" name="from" value={period.start ?? ""} />
            <input type="hidden" name="to" value={period.end ?? ""} />
            <Card flush title="Approved claims" description="Claims already selected for a payment run appear under Runs to confirm.">
              {available.length ? (
                <ApprovedTable key={`${period.start}/${period.end}/${available.map((item) => item.claimId).join(",")}`}
                  rows={available.map((item) => ({
                    id: item.claimId, claimNo: item.claimNo, staff: item.staff, job: item.jobCode ?? "Staff benefit",
                    approved: rm(item.approved), net: rm(item.net), amount: item.net, approvedOn: fmtTimestamp(item.approvedAt ? new Date(item.approvedAt) : null),
                    days: daysSince(item.approvedAt ? new Date(item.approvedAt) : null, t),
                  }))} />
              ) : <div className="p-5"><EmptyState icon={CircleCheckBig} title="No claims available for this period">
                Approved claims appear here when they are available for a payment run.
              </EmptyState></div>}
            </Card>
          </form>
        </>
      ) : (
        <>
          <RunList title="Payment runs" rows={runs} />
          {processed.length ? (
        <Card flush title="Previously recorded payments" description="The 50 most recent payments recorded before payment runs were introduced.">
          <Table head={["Claim", "Staff", "Payment date", { label: "Reference", className: "hidden md:table-cell" }, { label: "Amount", align: "right" }, ""]} empty="No claims have been marked as paid yet.">
            {processed.map((c) => (
              <tr key={c.id}>
                <Td>
                  <CellText primary={c.claimNo} secondary={c.title ?? undefined} />
                </Td>
                <Td className="whitespace-nowrap">{names.get(c.claimantId)}</Td>
                <Td>
                  <div className="whitespace-nowrap">{fmtDate(c.processedAt)}</div>
                  {recordedAt.has(c.id) ? <div className="mt-0.5 text-xs text-slate-500">Recorded {fmtTimestamp(recordedAt.get(c.id))}</div> : null}
                </Td>
                <Td className="hidden whitespace-nowrap md:table-cell">{c.paymentRef}</Td>
                <Td num className="font-medium text-slate-900">
                  {rm(c.totalApproved)}
                </Td>
                <Td className="w-px text-right">
                  {user.isAdmin ? <details className="group text-right">
                    <summary className="inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-[13px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900">
                      <Undo2 className="h-4 w-4" aria-hidden="true" />
                      Undo
                    </summary>
                    <form action={undoProcessed} className="mt-2 w-64 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-left">
                      <input type="hidden" name="claimId" value={c.id} />
                      <p className="text-sm text-slate-600">{c.claimNo} goes back to waiting for payment.</p>
                      <Field label="Reason" required>
                        <Input name="reason" required autoComplete="off" />
                      </Field>
                      <Button size="sm" variant="danger-outline" className="w-full">
                        Undo payment
                      </Button>
                    </form>
                  </details> : null}
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
          ) : null}
        </>
      )}
    </div>
  );
}

function RunList({ title, rows }: { title: string; rows: Array<typeof payrollRuns.$inferSelect> }) {
  return (
    <Card flush title={title}>
      <Table head={["Run", "Status", "Payment date", { label: "Total", align: "right" }, ""]} empty="No payment runs yet.">
        {rows.map((run) => {
          const href = `/processing/${run.id}`;
          return (
            <tr key={run.id}>
              <Td><CellText href={href} primary={payrollRef(run.id)} secondary={fmtTimestamp(run.createdAt)} /></Td>
              <Td><Badge dot color={run.voidedAt ? "gray" : run.paidAt ? "green" : "amber"}>
                {run.voidedAt ? run.paidAt ? "Reversed" : "Cancelled" : run.paidAt ? "Paid" : "Waiting for confirmation"}
              </Badge></Td>
              <Td>{fmtDate(run.paymentDate)}</Td>
              <Td num>{rm(payrollTotal(run.items))}</Td>
              <Td className="w-px text-right"><LinkButton href={href} variant="secondary" size="sm">Open</LinkButton></Td>
            </tr>
          );
        })}
      </Table>
    </Card>
  );
}
