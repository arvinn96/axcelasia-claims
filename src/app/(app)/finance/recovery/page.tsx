import { getDb } from "@/db";
import { rm, sum } from "@/lib/money";
import { BASIS_LABEL, AGEING_BUCKETS } from "@/lib/finance/billing";
import { requireRecoveryAccess } from "@/lib/finance/access";
import { recoveryRows, rollupByClient, rollupByLead, rollupByStream, type Rollup } from "@/lib/finance/recovery";
import { pctLabel } from "@/lib/finance/display";
import { Badge, Card, CellText, EmptyState, LinkButton, Notice, PageHeader, Stat, StatGrid, Table, Tabs, Td } from "@/components/ui";
import { PiggyBank } from "lucide-react";
import { RecoveryBar, StackedBar } from "../_components/Meter";

const VIEWS = [
  { key: "job", label: "By job code" },
  { key: "stream", label: "By stream" },
  { key: "client", label: "By client" },
  { key: "lead", label: "By engagement lead" },
] as const;

const R = (label: string, className?: string) => ({ label, align: "right" as const, className });

function Money({ n, tone }: { n: number; tone?: "margin" }) {
  if (tone === "margin") return <span className={n > 0 ? "text-emerald-700" : n < 0 ? "text-slate-700" : "text-slate-400"}>{n > 0 ? "+" : n < 0 ? "−" : ""}{rm(Math.abs(n))}</span>;
  return <span className={n === 0 ? "text-slate-400" : undefined}>{rm(n)}</span>;
}

function RollupTable({ first, rollups }: { first: string; rollups: Rollup[] }) {
  return (
    <Table
      head={[first, R("Job codes", "hidden xl:table-cell"), R("Cost"), R("Billed"), R("Still to bill"), R("Recovery"), R("Margin"), R("Written off", "hidden 2xl:table-cell")]}
      empty="No approved expenses yet."
    >
      {rollups.map((c) => (
        <tr key={c.key} className="hover:bg-slate-50/60">
          <Td className="font-medium text-slate-900">{c.label}</Td>
          <Td num className="hidden xl:table-cell">{c.jobs}</Td>
          <Td num>{rm(c.cost)}</Td>
          <Td num>{rm(c.billed)}</Td>
          <Td num className={c.stillToBill > 0 ? "font-medium text-slate-900" : undefined}><Money n={c.stillToBill} /></Td>
          <Td><RecoveryBar billed={c.billed} cost={c.cost} /></Td>
          <Td num><Money n={c.margin} tone="margin" /></Td>
          <Td num className="hidden 2xl:table-cell"><Money n={c.notRecoverable} /></Td>
        </tr>
      ))}
    </Table>
  );
}

export default async function Recovery({ searchParams }: { searchParams: Promise<{ by?: string }> }) {
  const access = await requireRecoveryAccess();
  const sp = await searchParams;
  const view = VIEWS.find((v) => v.key === sp.by)?.key ?? "job";
  const db = await getDb();
  const { rows, ageing } = await recoveryRows(db, access.jobIds ?? undefined);
  const totalCost = sum(rows.map((r) => r.cost));
  const totalBilled = sum(rows.map((r) => r.billed));
  const toBill = sum(rows.map((r) => r.stillToBill));
  const margin = sum(rows.map((r) => r.margin));
  const unbilled = sum(ageing);
  const counts = { job: rows.length, stream: rollupByStream(rows).length, client: rollupByClient(rows).length, lead: rollupByLead(rows).length };

  return (
    <div>
      <PageHeader
        title="Recovery"
        subtitle={access.full ? "How much of the expenses paid to staff is recovered from clients." : "Expenses and recovery on the job codes you lead."}
      />
      {!access.full ? <Notice tone="info">You see the job codes you lead as engagement lead. This view is read only.</Notice> : null}
      {!rows.length ? (
        <EmptyState icon={PiggyBank} title="No approved expenses yet" action={access.full ? <LinkButton variant="secondary" href="/finance">Go to Ready to bill</LinkButton> : undefined}>
          Recovery is worked out once claims on a job code are approved.
        </EmptyState>
      ) : (
        <>
          <StatGrid cols={4}>
            <Stat label="Approved cost" value={rm(totalCost)} hint={`${rows.length} job code${rows.length === 1 ? "" : "s"}`} />
            <Stat label="Billed to clients" value={rm(totalBilled)} hint={`Recovery ${pctLabel(totalCost > 0 ? (totalBilled / totalCost) * 100 : null)}`} />
            <Stat label="Still to bill" value={rm(toBill)} tone={toBill > 0 ? "attention" : "default"} href={access.full && toBill > 0 ? "/finance" : undefined} hint={toBill > 0 && access.full ? "Open Ready to bill" : undefined} />
            <Stat label="Margin on expenses" value={`${margin > 0 ? "+" : margin < 0 ? "−" : ""}${rm(Math.abs(margin))}`} hint="Billed minus cost" />
          </StatGrid>

          <Card title="Unbilled expenses by age" description="Approved, chargeable cost not yet invoiced, by days since approval." actions={<span className="num text-sm font-semibold text-slate-900">{rm(unbilled)}</span>}>
            <StackedBar
              format={rm}
              parts={AGEING_BUCKETS.map((label, i) => ({ label, value: ageing[i], color: ["bg-brand-500", "bg-brand-300", "bg-amber-400", "bg-red-500"][i] }))}
            />
          </Card>

          <Tabs
            active={view}
            items={VIEWS.map((v) => ({ key: v.key, label: v.label, href: v.key === "job" ? "/finance/recovery" : `/finance/recovery?by=${v.key}`, count: counts[v.key] }))}
          />
          <Card flush>
            {view === "client" ? (
              <RollupTable first="Client" rollups={rollupByClient(rows).map((c) => ({ ...c, key: String(c.clientId), label: c.clientName }))} />
            ) : view === "stream" ? (
              <RollupTable first="Client › stream" rollups={rollupByStream(rows)} />
            ) : view === "lead" ? (
              <>
                <RollupTable first="Engagement lead" rollups={rollupByLead(rows)} />
                <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">A job code with two engagement leads is counted under each of them, so these rows add up to more than the totals above.</p>
              </>
            ) : (
              <Table head={["Job code", R("Cost"), R("Billed"), R("Still to bill"), R("Recovery"), R("Margin"), R("Written off", "hidden 2xl:table-cell"), ""]} empty="No approved expenses yet.">
                {rows.map((r) => (
                  <tr key={r.jobId} className="hover:bg-slate-50/60">
                    <Td>
                      <CellText href={`/finance/recovery/${r.jobId}`} primary={r.code} secondary={`${r.clientName} › ${r.streamName}`} />
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        <Badge>{BASIS_LABEL[r.basis]}</Badge>
                        {r.warning ? <Badge color="amber" dot>Cost near the billable limit</Badge> : null}
                      </div>
                    </Td>
                    <Td num>{rm(r.cost)}</Td>
                    <Td num>{rm(r.billed)}</Td>
                    <Td num className={r.stillToBill > 0 ? "font-medium text-slate-900" : undefined}><Money n={r.stillToBill} /></Td>
                    <Td><RecoveryBar billed={r.billed} cost={r.cost} /></Td>
                    <Td num><Money n={r.margin} tone="margin" /></Td>
                    <Td num className="hidden 2xl:table-cell"><Money n={r.notRecoverable} /></Td>
                    <Td className="w-px text-right">
                      <LinkButton size="sm" variant="secondary" href={`/finance/recovery/${r.jobId}`}>Open</LinkButton>
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
