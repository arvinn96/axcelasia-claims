import { parseId } from "@/lib/finance/common";
import { notFound, redirect } from "next/navigation";
import { ChevronDown, FileDown, FileSpreadsheet, Paperclip, ReceiptText } from "lucide-react";
import { getDb } from "@/db";
import { requireRecoveryAccess } from "@/lib/finance/access";
import { logView } from "@/lib/views";
import { fmtDate } from "@/lib/dates";
import { rm, sum } from "@/lib/money";
import { BASIS_LABEL } from "@/lib/finance/billing";
import { projectSummary } from "@/lib/finance/summary";
import { pctLabel } from "@/lib/finance/display";
import { Badge, Card, CellText, KeyValues, LinkButton, PageHeader, Stat, StatGrid, Table, Tabs, Td } from "@/components/ui";

const BILLING_LABEL = { na: "Not billable", ready: "Ready to bill", billed: "Billed", not_recoverable: "Not recoverable" } as const;
const BILLING_COLOR = { na: "gray", ready: "blue", billed: "green", not_recoverable: "red" } as const;
const R = (label: string, className?: string) => ({ label, align: "right" as const, className });

function TotalRow({ cols, label, values }: { cols: number; label: string; values: string[] }) {
  return (
    <tr className="bg-slate-50/80 font-medium text-slate-900">
      <Td>{label}</Td>
      {Array.from({ length: cols - 1 - values.length }).map((_, i) => <Td key={i} />)}
      {values.map((v, i) => (
        <Td key={`v${i}`} num>
          {v}
        </Td>
      ))}
    </tr>
  );
}

export default async function ProjectSummary({ params, searchParams }: { params: Promise<{ jobId: string }>; searchParams: Promise<{ tab?: string }> }) {
  const access = await requireRecoveryAccess();
  const id = parseId((await params).jobId) ?? 0;
  const tab = (await searchParams).tab;
  if (access.jobIds && !access.jobIds.includes(id)) redirect("/forbidden");
  const db = await getDb();
  await logView(db, access.user.id, "project_summary", id);
  const s = id > 0 ? await projectSummary(db, id) : null;
  if (!s) notFound();
  const { job, b } = s;
  const active = tab === "billing" || tab === "lines" ? tab : "overview";
  const base = `/finance/recovery/${job.id}`;
  const readyCount = b.lines.filter((l) => l.billingStatus === "ready").length;
  const itemised = b.basis === "itemised";

  return (
    <div>
      <PageHeader
        back={{ href: "/finance/recovery", label: "Back to Recovery" }}
        title={job.code}
        subtitle={job.name}
        meta={
          <>
            <span>
              {s.client} › {s.stream}
            </span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span>
              {fmtDate(job.startDate)} to {fmtDate(job.endDate)}
            </span>
            <Badge color="blue">
              {BASIS_LABEL[b.basis]}
              {b.percent !== null ? ` · ${b.percent}%` : ""}
            </Badge>
          </>
        }
        actions={
          access.full ? (
            <>
              <LinkButton variant="secondary" icon={FileSpreadsheet} prefetch={false} href={`${base}/export`}>
                Excel
              </LinkButton>
              <details className="relative">
                <summary className="inline-flex h-9 cursor-pointer select-none items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-800 shadow-sm hover:border-slate-400 hover:bg-slate-50">
                  <FileDown className="h-4 w-4" aria-hidden="true" />
                  PDF pack
                  <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden="true" />
                </summary>
                <div className="absolute right-0 z-20 mt-1.5 w-72 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg">
                  <a href={`/finance/pack?job=${job.id}&version=client`} className="block rounded-lg px-3 py-2 hover:bg-slate-50">
                    <span className="block text-sm font-medium text-slate-900">Client version</span>
                    <span className="block text-xs text-slate-500">To send with the invoice. No staff rates or margin.</span>
                  </a>
                  <a href={`/finance/pack?job=${job.id}&version=internal`} className="block rounded-lg px-3 py-2 hover:bg-slate-50">
                    <span className="block text-sm font-medium text-slate-900">Internal version</span>
                    <span className="block text-xs text-slate-500">With staff rates, cost and margin.</span>
                  </a>
                  <p className="border-t border-slate-100 px-3 pb-1 pt-2 text-xs text-slate-500">All approved, chargeable expenses with their receipts. Building the PDF can take a few seconds.</p>
                </div>
              </details>
              <LinkButton icon={ReceiptText} href={`/finance/billing/new?job=${job.id}`}>
                Record billing
              </LinkButton>
            </>
          ) : undefined
        }
      />

      <StatGrid cols={4}>
        <Stat label="Approved cost" value={rm(b.cost)} hint={`${b.lines.length} line${b.lines.length === 1 ? "" : "s"}`} />
        <Stat
          label="Billable"
          value={rm(b.billable)}
          hint={b.basis === "percent_fee" && job.engagementFee !== null ? `${b.percent}% of the ${rm(job.engagementFee)} fee` : b.basis === "fixed" ? "Fixed amount" : BASIS_LABEL[b.basis]}
        />
        <Stat label="Still to bill" value={rm(b.stillToBill)} tone={b.stillToBill > 0 ? "attention" : "default"} hint={readyCount ? `${readyCount} line${readyCount === 1 ? "" : "s"} ready to bill` : "No lines waiting"} />
        <Stat label="Recovery" value={pctLabel(s.recovery)} hint={`${rm(b.billed)} billed in ${s.entries.length} invoice${s.entries.length === 1 ? "" : "s"}`} />
      </StatGrid>

      <Tabs
        active={active}
        items={[
          { key: "overview", label: "Overview", href: base },
          { key: "billing", label: "Billing records", href: `${base}?tab=billing`, count: s.entries.length },
          { key: "lines", label: "Expense lines", href: `${base}?tab=lines`, count: b.lines.length },
        ]}
      />

      {active === "overview" ? (
        <>
          <Card title="Recovery" description="Billed to the client against the approved cost.">
            <div>
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-sm">
                <span className="text-slate-700">
                  <span className="num font-semibold text-slate-900">{rm(b.billed)}</span> billed of <span className="num">{rm(b.cost)}</span> cost
                </span>
                <span className={`num font-semibold ${s.recovery !== null && s.recovery < 50 ? "text-amber-700" : "text-slate-900"}`}>{pctLabel(s.recovery)}</span>
              </div>
              <div className="h-2.5 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
                <div
                  className={`h-full rounded-full ${s.recovery === null ? "" : s.recovery >= 100 ? "bg-emerald-500" : s.recovery >= 50 ? "bg-brand-500" : "bg-amber-400"}`}
                  style={{ width: `${Math.min(100, Math.max(0, s.recovery ?? 0))}%` }}
                />
              </div>
            </div>
            <div className="mt-5">
              <KeyValues
                cols={4}
                items={[
                  { label: "Engagement fee", value: job.engagementFee !== null ? rm(job.engagementFee) : "–" },
                  { label: "Billable", value: rm(b.billable), hint: BASIS_LABEL[b.basis] },
                  { label: "Not recoverable", value: rm(b.notRecoverable) },
                  { label: "Margin on expenses", value: `${s.margin < 0 ? "−" : s.margin > 0 ? "+" : ""}${rm(Math.abs(s.margin))}`, hint: "Billed minus cost" },
                ]}
              />
            </div>
            {s.rates.length ? (
              <div className="mt-5 border-t border-slate-100 pt-4">
                <div className="mb-2 text-xs font-medium text-slate-500">Client rates used</div>
                <KeyValues cols={3} items={s.rates.map((r) => ({ label: r.category, value: r.text }))} />
              </div>
            ) : null}
          </Card>
          <div className="grid gap-x-6 lg:grid-cols-2">
            <Card flush title="Cost by category">
              <Table head={["Category", R("Cost"), ...(itemised ? [R("Billable")] : [])]} empty="No approved expenses.">
                {s.byCategory.map((c) => (
                  <tr key={c.name}>
                    <Td>{c.name}</Td>
                    <Td num>{rm(c.cost)}</Td>
                    {itemised ? <Td num>{rm(c.billable)}</Td> : null}
                  </tr>
                ))}
                {s.byCategory.length > 1 ? (
                  <TotalRow cols={itemised ? 3 : 2} label="Total" values={[rm(sum(s.byCategory.map((c) => c.cost))), ...(itemised ? [rm(sum(s.byCategory.map((c) => c.billable)))] : [])]} />
                ) : null}
              </Table>
            </Card>
            <Card flush title="Cost by staff member">
              <Table head={["Staff", R("Cost"), R("Share")]} empty="No approved expenses.">
                {s.byStaff.map((c) => (
                  <tr key={c.name}>
                    <Td>{c.name}</Td>
                    <Td num>{rm(c.cost)}</Td>
                    <Td num className="text-slate-500">{pctLabel(b.cost > 0 ? (c.cost / b.cost) * 100 : null, 0)}</Td>
                  </tr>
                ))}
                {s.byStaff.length > 1 ? <TotalRow cols={3} label="Total" values={[rm(b.cost), ""]} /> : null}
              </Table>
            </Card>
          </div>
        </>
      ) : active === "billing" ? (
        <Card flush title="Billing records" description="Invoices recorded against this job code.">
          <Table head={["Invoice", R("Proposed"), R("Billed"), R("Not recoverable"), "Reason and notes"]} empty="Nothing billed yet.">
            {s.entries.map((e) => (
              <tr key={e.id}>
                <Td>
                  <CellText primary={e.invoiceNo} secondary={fmtDate(e.invoiceDate)} />
                </Td>
                <Td num>{rm(e.proposedAmount)}</Td>
                <Td num className="font-medium text-slate-900">{rm(e.amountBilled)}</Td>
                <Td num>{e.notRecoverableAmount ? rm(e.notRecoverableAmount) : <span className="text-slate-400">–</span>}</Td>
                <Td className="text-slate-600">
                  {e.differenceReason ? <div className="text-slate-800">{e.differenceReason}</div> : null}
                  {e.notes ? <div className="text-xs text-slate-500">{e.notes}</div> : null}
                  {!e.differenceReason && !e.notes ? <span className="text-slate-400">–</span> : null}
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
      ) : (
        <Card flush title="Expense lines" description="Every approved line on this job code.">
          <Table head={["Expense", { label: "Staff", className: "hidden lg:table-cell" }, "Claim", R("Approved"), "Billing", ""]} empty="No approved expenses.">
            {b.lines.map((l) => {
              const recs = s.receipts.get(l.id) ?? [];
              return (
                <tr key={l.id}>
                  <Td>
                    <div className="font-medium text-slate-900">{l.categoryName}</div>
                    <div className="mt-0.5 max-w-md text-xs text-slate-500">
                      {fmtDate(l.expenseDate)}
                      {l.description ? ` · ${l.description}` : ""}
                      {!l.chargeable ? " · not charged to client" : ""}
                    </div>
                  </Td>
                  <Td className="hidden lg:table-cell">{s.names.get(l.claimantId)}</Td>
                  <Td className="whitespace-nowrap">
                    <CellText href={`/approvals/${l.claimId}`} primary={l.claimNo} />
                  </Td>
                  <Td num>{rm(l.amountApproved)}</Td>
                  <Td>
                    <Badge color={BILLING_COLOR[l.billingStatus]} dot>
                      {BILLING_LABEL[l.billingStatus]}
                    </Badge>
                  </Td>
                  <Td className="w-px whitespace-nowrap text-right">
                    {recs.length ? (
                      recs.map((f, i) => (
                        <a key={f.id} href={`/api/files/${f.id}`} target="_blank" rel="noopener" title={f.fileName} className="ml-1 inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[13px] font-medium text-brand-700 hover:bg-brand-50">
                          <Paperclip className="h-4 w-4" aria-hidden="true" />
                          Receipt{recs.length > 1 ? ` ${i + 1}` : ""}
                        </a>
                      ))
                    ) : (
                      <span className="text-xs text-slate-400">No receipt</span>
                    )}
                  </Td>
                </tr>
              );
            })}
          </Table>
        </Card>
      )}
    </div>
  );
}
