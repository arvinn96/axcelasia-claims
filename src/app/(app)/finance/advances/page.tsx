import { desc, inArray } from "drizzle-orm";
import { Banknote, HandCoins } from "lucide-react";
import { getDb } from "@/db";
import { advanceSettlements, advances, claims, jobCodes, users } from "@/db/schema";
import { requireFinance } from "@/lib/auth";
import { daysBetween, fmtDate, today } from "@/lib/dates";
import { fmtTimestamp } from "@/lib/timestamps";
import { rm, sum } from "@/lib/money";
import { userNames } from "@/lib/finance/common";
import { daysLabel, daysSince } from "@/lib/finance/display";
import { DateInput } from "@/components/DateInput";
import { Select, Badge, Button, Card, CellText, EmptyState, Field, Input, Textarea, Notice, PageHeader, Stat, StatGrid, Table, Tabs, Td, type BadgeColor } from "@/components/ui";
import { AgeLabel } from "../_components/Meter";
import { decideAdvanceAsAdmin, recordAdvancePayment, recordAdvanceSettlement } from "./actions";

const LABEL: Record<string, string> = { pending: "Waiting for approval", approved: "Approved, not yet paid", rejected: "Rejected", paid: "Paid", settled: "Settled" };
const COLOR: Record<string, BadgeColor> = { pending: "blue", approved: "amber", rejected: "red", paid: "purple", settled: "green" };
const R = (label: string, className?: string) => ({ label, align: "right" as const, className });

export default async function FinanceAdvances({ searchParams }: { searchParams: Promise<{ error?: string; done?: string; tab?: string }> }) {
  const me = await requireFinance();
  const sp = await searchParams;
  const db = await getDb();
  const rows = await db.select().from(advances).orderBy(desc(advances.id));
  const names = await userNames(db);
  const jobs = new Map((await db.select().from(jobCodes)).map((j) => [j.id, j.code]));
  const noManager = new Set((await db.select().from(users)).filter((u) => !u.reportsToId).map((u) => u.id));
  const orphan = rows.filter((a) => a.status === "pending" && noManager.has(a.claimantId));
  const t = today();
  const age = (a: (typeof rows)[number]) => (a.paidDate ? Math.max(0, daysBetween(a.paidDate, t)) : null);
  const paidOpen = rows.filter((a) => a.status === "paid").sort((x, y) => (age(y) ?? 0) - (age(x) ?? 0));
  const toPay = rows.filter((a) => a.status === "approved").sort((x, y) => x.id - y.id);
  const settlements = await db.select().from(advanceSettlements).orderBy(advanceSettlements.id);
  const claimRows = await db.select().from(claims).where(inArray(claims.status, ["approved", "processed"]));
  const claimNo = new Map(claimRows.map((c) => [c.id, c.claimNo]));
  const usedOnClaim = new Map<number, number>();
  for (const st of settlements) if (st.claimId) usedOnClaim.set(st.claimId, (usedOnClaim.get(st.claimId) ?? 0) + st.amount);
  const claimsFor = (claimantId: number) =>
    claimRows
      .filter((c) => c.claimantId === claimantId)
      .map((c) => ({ id: c.id, claimNo: c.claimNo, title: c.title, left: Math.round(((c.totalApproved ?? 0) - (usedOnClaim.get(c.id) ?? 0)) * 100) / 100 }))
      .filter((c) => c.left > 0);
  const outstanding = sum(paidOpen.map((a) => a.amount - a.amountSettled));
  const overdue = paidOpen.filter((a) => (age(a) ?? 0) > 60).length;
  const tab = sp.tab === "pay" || sp.tab === "outstanding" || sp.tab === "all" ? sp.tab : toPay.length ? "pay" : "outstanding";

  return (
    <div>
      <PageHeader title="Advances" subtitle="Cash advances to staff for fieldwork: pay them, then settle them against the staff member's approved claims." />
      {sp.error ? <Notice tone="error">{sp.error}</Notice> : null}
      {sp.done ? <Notice tone="success">{sp.done}.</Notice> : null}

      <StatGrid cols={4}>
        <Stat label="Approved, not yet paid" value={rm(sum(toPay.map((a) => a.amount)))} hint={`${toPay.length} advance${toPay.length === 1 ? "" : "s"} to pay`} tone={toPay.length ? "attention" : "default"} href={toPay.length ? "/finance/advances?tab=pay" : undefined} />
        <Stat label="Outstanding" value={rm(outstanding)} hint="Paid, not yet settled" href="/finance/advances?tab=outstanding" />
        <Stat label="Overdue" value={overdue} hint="Paid more than 60 days ago" tone={overdue ? "attention" : "default"} />
        <Stat label="Waiting for a manager" value={rows.filter((a) => a.status === "pending").length} hint="Not yet approved" />
      </StatGrid>

      {orphan.length ? (
        <Card flush title={`Advances with no line manager (${orphan.length})`} description={`These staff have no line manager, so nobody can approve their advances. ${me.isAdmin ? "As an administrator you can decide them here." : "Ask an administrator to decide them."}`}>
          <ul className="divide-y divide-slate-100">
            {orphan.map((a) => (
              <li key={a.id} className="grid gap-4 px-5 py-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
                <div className="min-w-0">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-medium text-slate-900">{names.get(a.claimantId)}</span>
                    <span className="num font-semibold">{rm(a.amount)}</span>
                  </div>
                  <div className="text-sm text-slate-600">{a.reason}</div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    {a.jobCodeId ? `${jobs.get(a.jobCodeId)} · ` : ""}Requested {fmtTimestamp(a.createdAt)}
                  </div>
                </div>
                {me.isAdmin ? (
                  <form action={decideAdvanceAsAdmin} className="space-y-2">
                    <input type="hidden" name="advanceId" value={a.id} />
                    <Textarea name="comment" rows={2} placeholder="Comment (required if you reject)" aria-label="Comment" className="min-h-0" />
                    <div className="flex gap-2">
                      <Button size="sm" name="decision" value="approve">Approve</Button>
                      <Button size="sm" name="decision" value="reject" variant="danger-outline" className="ml-auto">Reject</Button>
                    </div>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Tabs
        active={tab}
        items={[
          { key: "pay", label: "To pay", href: "/finance/advances?tab=pay", count: toPay.length },
          { key: "outstanding", label: "Outstanding", href: "/finance/advances?tab=outstanding", count: paidOpen.length },
          { key: "all", label: "All advances", href: "/finance/advances?tab=all", count: rows.length },
        ]}
      />

      {tab === "pay" ? (
        <Card flush title="Approved, waiting for payment" description="Record the payment once the money has been transferred.">
          {toPay.length ? (
            <ul className="divide-y divide-slate-100">
              {toPay.map((a) => (
                <li key={a.id} className="grid gap-4 px-5 py-4 xl:grid-cols-[minmax(0,1fr)_auto] xl:items-end">
                  <div className="min-w-0">
                    <div className="flex items-baseline justify-between gap-3 xl:justify-start">
                      <span className="font-medium text-slate-900">{names.get(a.claimantId)}</span>
                      <span className="num font-semibold text-slate-900 xl:hidden">{rm(a.amount)}</span>
                    </div>
                    <div className="text-sm text-slate-600">{a.reason}</div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {a.jobCodeId ? `${jobs.get(a.jobCodeId)} · ` : ""}Requested {fmtTimestamp(a.createdAt)}
                      {a.approverId ? ` · approved by ${names.get(a.approverId)}` : ""}
                      {" · "}waiting {daysLabel(daysSince(a.createdAt, t)).toLowerCase()}
                    </div>
                  </div>
                  <form action={recordAdvancePayment} className="flex flex-wrap items-end gap-3">
                    <input type="hidden" name="advanceId" value={a.id} />
                    <div className="num hidden w-28 pb-2 text-right font-semibold text-slate-900 xl:block">{rm(a.amount)}</div>
                    <Field label="Paid on" className="w-40">
                      <DateInput name="paidDate" defaultValue={t} required />
                    </Field>
                    <Field label="Payment reference" className="w-44">
                      <Input name="paymentRef" required autoComplete="off" />
                    </Field>
                    <Button icon={Banknote}>Record payment</Button>
                  </form>
                </li>
              ))}
            </ul>
          ) : (
            <div className="p-5">
              <EmptyState icon={HandCoins} title="Nothing to pay">Advances appear here once a line manager approves them.</EmptyState>
            </div>
          )}
        </Card>
      ) : tab === "outstanding" ? (
        <Card flush title="Paid, not yet settled" description="Settle an advance against the staff member's approved claim when they claim the expenses. Oldest first.">
          {paidOpen.length ? (
            <ul className="divide-y divide-slate-100">
              {paidOpen.map((a) => {
                const open = Math.round((a.amount - a.amountSettled) * 100) / 100;
                const options = claimsFor(a.claimantId);
                return (
                  <li key={a.id} className="grid gap-4 px-5 py-4 xl:grid-cols-[minmax(0,1fr)_auto] xl:items-end">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="font-medium text-slate-900">{names.get(a.claimantId)}</span>
                        <AgeLabel days={age(a) ?? 0} />
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {a.jobCodeId ? `${jobs.get(a.jobCodeId)} · ` : ""}Paid {fmtDate(a.paidDate)}
                        {a.paymentRef ? ` · ${a.paymentRef}` : ""}
                      </div>
                      <div className="mt-1.5 text-sm">
                        <span className="num font-semibold text-slate-900">{rm(open)}</span>
                        <span className="text-slate-500"> outstanding of {rm(a.amount)}</span>
                      </div>
                    </div>
                    {options.length ? (
                      <form action={recordAdvanceSettlement} className="flex flex-wrap items-end gap-3">
                        <input type="hidden" name="advanceId" value={a.id} />
                        <Field label="Approved claim" className="w-72 max-w-full">
                          <Select name="claimId" required defaultValue={options[0].id}>
                            {options.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.claimNo} · RM {c.left.toFixed(2)} left{c.title ? ` · ${c.title}` : ""}
                              </option>
                            ))}
                          </Select>
                        </Field>
                        <Field label="Amount (RM)" className="w-32">
                          <Input type="number" name="amount" inputMode="decimal" step="0.01" min="0.01" max={open} defaultValue={Math.min(open, options[0].left).toFixed(2)} required className="num text-right" />
                        </Field>
                        <Button variant="secondary">Settle</Button>
                      </form>
                    ) : (
                      <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-500 xl:max-w-xs">No approved claim from {names.get(a.claimantId)?.split(" ")[0]} to settle against yet.</p>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="p-5">
              <EmptyState icon={HandCoins} title="No outstanding advances">Everything paid has been settled against claims.</EmptyState>
            </div>
          )}
        </Card>
      ) : (
        <Card flush title="All advances" description="Newest first.">
          <Table head={["Staff", { label: "Reason", className: "hidden lg:table-cell" }, "Status", { label: "Paid", className: "hidden md:table-cell" }, R("Amount"), R("Settled")]} empty="No advances yet.">
            {rows.map((a) => {
              const st = settlements.filter((x) => x.advanceId === a.id);
              return (
                <tr key={a.id}>
                  <Td className="whitespace-nowrap">
                    <CellText primary={names.get(a.claimantId) ?? "Unknown"} secondary={`${a.jobCodeId ? `${jobs.get(a.jobCodeId)} · ` : ""}Requested ${fmtTimestamp(a.createdAt)}`} />
                  </Td>
                  <Td className="hidden max-w-xs lg:table-cell">
                    <div className="text-slate-700">{a.reason}</div>
                    {a.approverComment ? <div className="mt-0.5 text-xs text-slate-500">Manager: {a.approverComment}</div> : null}
                  </Td>
                  <Td>
                    <Badge color={COLOR[a.status]} dot>
                      {LABEL[a.status] ?? a.status}
                    </Badge>
                  </Td>
                  <Td className="hidden whitespace-nowrap md:table-cell">
                    {a.paidDate ? <CellText primary={fmtDate(a.paidDate)} secondary={a.paymentRef ?? undefined} /> : <span className="text-slate-400">–</span>}
                  </Td>
                  <Td num>{rm(a.amount)}</Td>
                  <Td num>
                    {a.status === "paid" || a.status === "settled" ? (
                      <>
                        {rm(a.amountSettled)}
                        {st.map((x) => (
                          <div key={x.id} className="mt-0.5 text-xs text-slate-500">
                            {rm(x.amount)} on {x.claimId ? claimNo.get(x.claimId) ?? "a claim" : "a claim"}
                            <div>{fmtTimestamp(x.createdAt)}</div>
                          </div>
                        ))}
                      </>
                    ) : (
                      <span className="text-slate-400">–</span>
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
