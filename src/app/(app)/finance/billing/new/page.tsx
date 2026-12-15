import type { ReactNode } from "react";
import { parseId } from "@/lib/finance/common";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { jobCodes } from "@/db/schema";
import { requireFinance } from "@/lib/auth";
import { fmtDate, today } from "@/lib/dates";
import { rm, sum } from "@/lib/money";
import { BASIS_LABEL, computeBillable, jobsWithClient } from "@/lib/finance/billing";
import { DIFFERENCE_REASONS, userNames } from "@/lib/finance/common";
import { plural } from "@/lib/finance/display";
import { DateInput } from "@/components/DateInput";
import { WorkingButton } from "@/components/WorkingButton";
import { Badge, Button, Card, Field, Input, LinkButton, Notice, PageHeader, Table, Td, Textarea } from "@/components/ui";
import { recordBilling } from "../actions";
import { BilledAmount } from "../_components/BilledAmount";
import { InvoiceForm, ProposalAmount } from "../_components/InvoiceForm";

function Row({ label, value, strong, muted }: { label: string; value: ReactNode; strong?: boolean; muted?: boolean }) {
  return (
    <div className={strong ? "flex items-baseline justify-between gap-3 border-t border-slate-100 pt-2.5" : "flex items-baseline justify-between gap-3"}>
      <dt className={strong ? "font-medium text-slate-900" : "text-slate-500"}>{label}</dt>
      <dd className={strong ? "num text-lg font-semibold text-slate-900" : muted ? "num text-slate-500" : "num text-slate-800"}>{value}</dd>
    </div>
  );
}

export default async function NewBilling({ searchParams }: { searchParams: Promise<{ job?: string; error?: string }> }) {
  await requireFinance();
  const sp = await searchParams;
  const db = await getDb();
  const jobId = parseId(sp.job) ?? 0;
  const [job] = jobId > 0 ? await db.select().from(jobCodes).where(eq(jobCodes.id, jobId)) : [];
  if (!job) notFound();
  const b = await computeBillable(db, job.id);
  const names = await userNames(db);
  const jc = (await jobsWithClient(db)).find((j) => j.job.id === job.id);
  const covered = b.readyLines.length > 0 && (b.basis === "percent_fee" || b.basis === "fixed") && b.stillToBill === 0;
  const itemised = b.basis === "itemised";
  const readyCost = sum(b.readyLines.map((l) => l.amountApproved));

  return (
    <div>
      <PageHeader
        back={{ href: "/finance", label: "Back to Ready to bill" }}
        title={`Record billing · ${job.code}`}
        subtitle={job.name}
        meta={
          <>
            {jc ? <span>{jc.clientName} › {jc.streamName}</span> : null}
            <Badge color="blue">{b.percent !== null ? `${b.percent}% of fee` : BASIS_LABEL[b.basis]}</Badge>
          </>
        }
        actions={<LinkButton variant="secondary" href={`/finance/recovery/${job.id}`}>Project summary</LinkButton>}
      />
      {sp.error ? <Notice tone="error" title="The billing record was not saved">{sp.error}</Notice> : null}
      {covered ? (
        <Notice tone="info" title="Already covered by the fee">
          Everything billable on this job code has been invoiced, so these lines add nothing to bill. Use “Mark lines as covered” at the bottom of the page instead of entering an invoice.
        </Notice>
      ) : null}

      <InvoiceForm action={recordBilling} basis={b.basis} projectBalance={b.stillToBill} lines={b.readyLines.map(({ id, billable }) => ({ id, billable }))}>
        <input type="hidden" name="jobId" value={job.id} />
        <div className="grid gap-x-6 lg:grid-cols-[minmax(0,1fr)_19rem]">
          <div className="min-w-0">
            <Card
              flush
              title="Lines on this invoice"
              description={b.readyLines.length ? `${plural(b.readyLines.length, "approved line")} ready to bill, ${rm(readyCost)} at cost. Untick any line that is not on this invoice.` : undefined}
            >
              <Table
                head={[
                  { label: <span className="sr-only">Include</span>, className: "w-10" },
                  "Expense",
                  { label: "Staff", className: "hidden md:table-cell" },
                  { label: "Cost", align: "right" },
                  ...(itemised ? [{ label: "Billable", align: "right" as const }] : []),
                ]}
                empty="No lines are ready to bill. You can still record an invoice without lines."
              >
                {b.readyLines.map((l) => (
                  <tr key={l.id} className="has-[:checked]:bg-brand-50/30">
                    <Td className="w-10 pr-0">
                      <input type="checkbox" name="line" value={l.id} defaultChecked aria-label={`Include ${l.categoryName} on ${fmtDate(l.expenseDate)}`} className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500" />
                    </Td>
                    <Td>
                      <div className="font-medium text-slate-900">{l.categoryName}</div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {fmtDate(l.expenseDate)} · {l.claimNo}
                        {l.description ? ` · ${l.description}` : ""}
                      </div>
                    </Td>
                    <Td className="hidden whitespace-nowrap md:table-cell">{names.get(l.claimantId)}</Td>
                    <Td num>{rm(l.amountApproved)}</Td>
                    {itemised ? (
                      <Td num>
                        <span className="font-medium text-slate-900">{rm(l.billable)}</span>
                        {l.rateNote ? <div className="mt-0.5 text-xs text-slate-500">{l.rateNote}</div> : null}
                      </Td>
                    ) : null}
                  </tr>
                ))}
              </Table>
            </Card>

            <Card
              title="Invoice"
              description="As it appears on the invoice sent to the client."
              footer={
                <>
                  <WorkingButton size="lg" working="Saving billing record…" detail="Recording the invoice and marking its lines as billed.">
                    Save billing record
                  </WorkingButton>
                  <LinkButton variant="ghost" href="/finance">
                    Cancel
                  </LinkButton>
                </>
              }
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Invoice number" required>
                  <Input name="invoiceNo" required autoComplete="off" />
                </Field>
                <Field label="Invoice date" required>
                  <DateInput name="invoiceDate" defaultValue={today()} required />
                </Field>
                <BilledAmount reasons={DIFFERENCE_REASONS} />
                <Field label="Notes" className="sm:col-span-2" hint="Optional. Kept with the billing record.">
                  <Textarea name="notes" rows={2} />
                </Field>
              </div>
            </Card>

            {covered ? (
              <Card title="Already covered by the fee" description="No invoice amount is recorded; the ticked lines are marked as covered.">
                <Button name="mode" value="covered" variant="secondary" formNoValidate>
                  Mark selected lines as covered by fee already billed
                </Button>
              </Card>
            ) : null}
          </div>

          <aside className="lg:col-start-2 lg:row-start-1">
            <div className="lg:sticky lg:top-24">
              <Card title="Proposed for this invoice">
                <dl className="space-y-2 text-sm">
                  <Row label="Project approved cost" value={rm(b.cost)} />
                  <Row label={`Project billable (${BASIS_LABEL[b.basis].toLowerCase()})`} value={rm(b.billable)} />
                  <Row label="Already billed" value={b.billed ? `− ${rm(b.billed)}` : rm(0)} muted={!b.billed} />
                  <Row label="Not recoverable" value={b.notRecoverable ? `− ${rm(b.notRecoverable)}` : rm(0)} muted={!b.notRecoverable} />
                  <Row label="Proposed" value={<ProposalAmount />} strong />
                </dl>
                <p className="mt-3 text-xs leading-relaxed text-slate-500">
                  {itemised
                    ? "The proposal totals the selected expenses at the client's billing rates."
                    : b.basis === "percent_fee"
                      ? `${b.percent ?? 0}% of the engagement fee, less what is already billed.`
                      : b.basis === "fixed"
                        ? "A fixed amount agreed with the client, less what is already billed."
                        : "This job code is not billable."}{" "}
                  If the invoice amount differs, you will be asked why.
                </p>
              </Card>
            </div>
          </aside>
        </div>
      </InvoiceForm>
    </div>
  );
}
