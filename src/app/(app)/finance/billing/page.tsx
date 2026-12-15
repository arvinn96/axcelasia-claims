import { desc, eq } from "drizzle-orm";
import { FileDown, ListChecks, ReceiptText } from "lucide-react";
import { getDb } from "@/db";
import { billingEntries, jobCodes } from "@/db/schema";
import { requireFinance } from "@/lib/auth";
import { fmtDate } from "@/lib/dates";
import { fmtTimestamp } from "@/lib/timestamps";
import { rm, round2, sum } from "@/lib/money";
import { parseId, userNames } from "@/lib/finance/common";
import { Badge, Card, CellText, EmptyState, LinkButton, Notice, PageHeader, Stat, StatGrid, Table, Td } from "@/components/ui";

const COVERED = "Covered by fee already billed";

export default async function BillingList({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  await requireFinance();
  const sp = await searchParams;
  const db = await getDb();
  const rows = await db
    .select({ e: billingEntries, code: jobCodes.code, jobName: jobCodes.name })
    .from(billingEntries)
    .innerJoin(jobCodes, eq(jobCodes.id, billingEntries.jobCodeId))
    .orderBy(desc(billingEntries.invoiceDate), desc(billingEntries.id));
  const names = await userNames(db);
  const savedId = parseId(sp.saved);
  const saved = savedId ? rows.find((r) => r.e.id === savedId) : undefined;
  const invoices = rows.filter((r) => r.e.differenceReason !== COVERED);
  const diffTotal = sum(invoices.map((r) => round2(r.e.amountBilled - (r.e.proposedAmount ?? 0))));

  return (
    <div>
      <PageHeader
        title="Billing records"
        subtitle="Invoices raised to recover expenses from clients, newest first."
        actions={<LinkButton variant="secondary" icon={ListChecks} href="/finance">Ready to bill</LinkButton>}
      />
      {saved ? (
        <Notice
          tone="success"
          title={`Billing record saved for ${saved.code}`}
          action={
            <LinkButton size="sm" variant="secondary" icon={FileDown} prefetch={false} href={`/finance/pack?job=${saved.e.jobCodeId}&entry=${saved.e.id}&version=client`}>
              Client PDF pack
            </LinkButton>
          }
        >
          {saved.e.differenceReason === COVERED ? "The selected lines are marked as covered by the fee already billed." : `Invoice ${saved.e.invoiceNo} for ${rm(saved.e.amountBilled)}. Download the client pack to send with the invoice.`}
        </Notice>
      ) : null}
      {!rows.length ? (
        <EmptyState icon={ReceiptText} title="No billing recorded yet" action={<LinkButton href="/finance">Go to Ready to bill</LinkButton>}>
          When you record an invoice for a job code from Ready to bill, it is listed here with its client pack.
        </EmptyState>
      ) : (
        <>
          <StatGrid cols={4}>
            <Stat label="Invoices" value={invoices.length} hint={rows.length > invoices.length ? `Plus ${rows.length - invoices.length} covered by fee` : "Recorded so far"} />
            <Stat label="Billed" value={rm(sum(invoices.map((r) => r.e.amountBilled)))} />
            <Stat label="Billed vs proposed" value={diffTotal === 0 ? rm(0) : `${diffTotal > 0 ? "+" : "−"}${rm(Math.abs(diffTotal))}`} hint="Total of all differences" />
            <Stat label="Not recoverable" value={rm(sum(rows.map((r) => r.e.notRecoverableAmount)))} hint="Written off on invoices" />
          </StatGrid>
          <Card flush title="Invoices">
            <Table
              head={[
                "Invoice",
                "Job code",
                { label: "Proposed", align: "right" },
                { label: "Billed", align: "right" },
                { label: "Difference", align: "right" },
                { label: "Not recoverable", align: "right", className: "hidden 2xl:table-cell" },
                { label: "Recorded by", className: "hidden xl:table-cell" },
                "",
              ]}
            >
              {rows.map(({ e, code, jobName }) => {
                const diff = round2(e.amountBilled - (e.proposedAmount ?? 0));
                const covered = e.differenceReason === COVERED;
                return (
                  <tr key={e.id} className={e.id === savedId ? "bg-emerald-50/50" : "hover:bg-slate-50/60"}>
                    <Td className="whitespace-nowrap">
                      {covered ? <Badge color="gray">Covered by fee</Badge> : <div className="font-medium text-slate-900">{e.invoiceNo}</div>}
                      <div className="mt-0.5 text-xs text-slate-500">{fmtDate(e.invoiceDate)}</div>
                    </Td>
                    <Td className="whitespace-nowrap">
                      <CellText href={`/finance/recovery/${e.jobCodeId}`} primary={code} secondary={<span className="block max-w-[12rem] truncate">{jobName}</span>} />
                    </Td>
                    <Td num>{covered ? <span className="text-slate-400">–</span> : rm(e.proposedAmount)}</Td>
                    <Td num className="font-medium text-slate-900">{covered ? <span className="font-normal text-slate-400">–</span> : rm(e.amountBilled)}</Td>
                    <Td num>
                      {diff === 0 || covered ? (
                        <span className="text-slate-400">–</span>
                      ) : (
                        <>
                          <span className={diff < 0 ? "text-amber-700" : "text-slate-900"}>
                            {diff > 0 ? "+" : "−"}
                            {rm(Math.abs(diff))}
                          </span>
                          {e.differenceReason ? <div className="mt-0.5 text-xs text-slate-500">{e.differenceReason}</div> : null}
                        </>
                      )}
                    </Td>
                    <Td num className="hidden 2xl:table-cell">{e.notRecoverableAmount > 0 ? rm(e.notRecoverableAmount) : <span className="text-slate-400">–</span>}</Td>
                    <Td className="hidden whitespace-nowrap xl:table-cell">
                      <CellText primary={names.get(e.recordedById) ?? "Unknown"} secondary={fmtTimestamp(e.createdAt)} />
                    </Td>
                    <Td className="w-px text-right">
                      <LinkButton size="sm" variant="secondary" icon={FileDown} prefetch={false} href={`/finance/pack?job=${e.jobCodeId}&entry=${e.id}&version=client`}>
                        Client pack
                      </LinkButton>
                    </Td>
                  </tr>
                );
              })}
            </Table>
          </Card>
        </>
      )}
    </div>
  );
}
