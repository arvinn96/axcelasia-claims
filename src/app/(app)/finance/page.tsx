import { FileDown, ReceiptText } from "lucide-react";
import { getDb } from "@/db";
import { requireFinance } from "@/lib/auth";
import { today } from "@/lib/dates";
import { rm, sum } from "@/lib/money";
import { BASIS_LABEL, ageDays, computeBillable, jobsWithClient } from "@/lib/finance/billing";
import { plural } from "@/lib/finance/display";
import { Badge, Card, CellText, EmptyState, LinkButton, PageHeader, Stat, StatGrid, Table, Td } from "@/components/ui";
import { AgeLabel } from "./_components/Meter";

export default async function ReadyToBill() {
  await requireFinance();
  const db = await getDb();
  const jobs = await jobsWithClient(db);
  const t = today();
  const rows = [];
  for (const j of jobs) {
    const b = await computeBillable(db, j.job.id);
    if (!b.readyLines.length) continue;
    const oldest = Math.max(...b.readyLines.map((l) => ageDays(l.claimDecidedAt, t)));
    const covered = (b.basis === "percent_fee" || b.basis === "fixed") && b.stillToBill === 0;
    rows.push({ j, b, covered, oldest, readyCost: sum(b.readyLines.map((l) => l.amountApproved)) });
  }
  rows.sort((a, b) => b.oldest - a.oldest);
  const oldest = rows.length ? Math.max(...rows.map((r) => r.oldest)) : 0;
  const readyLines = rows.reduce((a, r) => a + r.b.readyLines.length, 0);

  return (
    <div>
      <PageHeader
        title="Ready to bill"
        subtitle="Approved, chargeable expenses that have not been invoiced to the client yet. Oldest first."
        actions={<LinkButton variant="secondary" icon={ReceiptText} href="/finance/billing">Billing records</LinkButton>}
      />
      {!rows.length ? (
        <EmptyState icon={ReceiptText} title="Nothing is waiting to be billed" action={<LinkButton variant="secondary" href="/finance/billing">View billing records</LinkButton>}>
          Approved, chargeable expenses appear here as soon as a manager approves a claim on a billable job code.
        </EmptyState>
      ) : (
        <>
          <StatGrid cols={4}>
            <Stat label="Job codes to bill" value={rows.length} hint={plural(readyLines, "expense line")} />
            <Stat label="Approved cost" value={rm(sum(rows.map((r) => r.readyCost)))} hint="Paid or payable to staff" />
            <Stat label="Proposed to bill" value={rm(sum(rows.map((r) => (r.covered ? 0 : r.b.stillToBill))))} hint="At client rates, before you adjust" />
            <Stat label="Oldest approval" value={`${oldest} day${oldest === 1 ? "" : "s"}`} tone={oldest > 60 ? "attention" : "default"} hint={oldest > 60 ? "Bill these first" : "Since the claim was approved"} />
          </StatGrid>
          <Card flush title="Job codes with expenses to bill" description="Open a job code to see its lines, client pack and recovery.">
            <Table
              head={[
                "Job code",
                { label: "Client", className: "hidden lg:table-cell" },
                { label: "Lines", align: "right" },
                { label: "Approved cost", align: "right" },
                { label: "To bill", align: "right" },
                "Oldest",
                "",
              ]}
            >
              {rows.map(({ j, b, covered, oldest, readyCost }) => (
                <tr key={j.job.id} className="hover:bg-slate-50/60">
                  <Td>
                    <CellText href={`/finance/recovery/${j.job.id}`} primary={j.job.code} secondary={j.job.name} />
                    <div className="mt-1 text-xs text-slate-500 lg:hidden">{j.clientName}</div>
                  </Td>
                  <Td className="hidden lg:table-cell">
                    <CellText primary={j.clientName} secondary={`${j.streamName} · ${BASIS_LABEL[b.basis]}`} />
                  </Td>
                  <Td num>{b.readyLines.length}</Td>
                  <Td num>{rm(readyCost)}</Td>
                  <Td num className="font-medium text-slate-900">
                    {covered ? <Badge color="gray">Covered by fee</Badge> : rm(b.stillToBill)}
                    {b.billed > 0 && !covered ? <div className="mt-0.5 text-xs font-normal text-slate-500">of {rm(b.billable)}</div> : null}
                  </Td>
                  <Td>
                    <AgeLabel days={oldest} />
                  </Td>
                  <Td className="w-px">
                    <div className="flex items-center justify-end gap-1">
                      <LinkButton
                        size="sm"
                        variant="ghost"
                        prefetch={false}
                        href={`/finance/pack?job=${j.job.id}&scope=ready&version=client`}
                        aria-label={`Preview client pack for ${j.job.code}`}
                        title="Preview client pack (PDF)"
                        className="w-8 px-0 text-slate-500 hover:text-brand-700"
                        icon={FileDown}
                      />
                      <LinkButton size="sm" variant="secondary" href={`/finance/billing/new?job=${j.job.id}`}>
                        {covered ? "Record as covered" : "Record billing"}
                      </LinkButton>
                    </div>
                  </Td>
                </tr>
              ))}
            </Table>
          </Card>
        </>
      )}
    </div>
  );
}
