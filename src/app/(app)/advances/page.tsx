import { desc, eq } from "drizzle-orm";
import { Banknote, Hourglass, Plus, Wallet } from "lucide-react";
import { getDb } from "@/db";
import { advances, jobCodes } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { jobPhase, myJobCodes } from "@/lib/jobcodes";
import { fmtDate } from "@/lib/dates";
import { fmtTimestamp } from "@/lib/timestamps";
import { rm, round2 } from "@/lib/money";
import { Badge, Button, Card, CellText, LinkButton, Field, Input, Notice, PageHeader, Select, Stat, StatGrid, Table, Td, Textarea, type BadgeColor } from "@/components/ui";
import { DesktopOnly, MiniStats, MobileItem, MobileList } from "../claims/_components/List";
import { requestAdvance } from "./actions";

const STATUS: Record<string, { label: string; color: BadgeColor }> = {
  pending: { label: "Waiting for approval", color: "blue" },
  approved: { label: "Approved, to be paid", color: "green" },
  rejected: { label: "Rejected", color: "red" },
  paid: { label: "Paid", color: "purple" },
  settled: { label: "Settled", color: "gray" },
};

export default async function AdvancesPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const user = await requireUser();
  const db = await getDb();
  const sp = await searchParams;
  const rows = await db.select().from(advances).where(eq(advances.claimantId, user.id)).orderBy(desc(advances.id));
  const jobs = new Map((await db.select().from(jobCodes)).map((j) => [j.id, j]));
  const mine = (await myJobCodes(db, user.id)).filter((j) => ["active", "buffer"].includes(jobPhase(j)));
  const outstanding = round2(rows.filter((r) => r.status === "paid" || r.status === "settled").reduce((a, r) => a + r.amount - r.amountSettled, 0));
  const waiting = rows.filter((r) => r.status === "pending");
  const toBePaid = round2(rows.filter((r) => r.status === "approved").reduce((a, r) => a + r.amount, 0));
  const badge = (s: string) => (
    <Badge color={STATUS[s]?.color ?? "gray"} dot>
      {STATUS[s]?.label ?? s}
    </Badge>
  );

  return (
    <div>
      <PageHeader
        title="My advances"
        subtitle="Cash advances for fieldwork. Settle them against your claims afterwards."
        actions={rows.length ? <LinkButton href="#request" icon={Plus}>Request an advance</LinkButton> : null}
      />
      {sp.error ? <Notice tone="error">{sp.error}</Notice> : null}
      {sp.notice ? <Notice tone="success">{sp.notice}</Notice> : null}

      {rows.length ? (
        <>
          <MiniStats
            items={[
              { label: "Outstanding", value: rm(outstanding), tone: outstanding > 0 ? "attention" : "default" },
              { label: "Waiting", value: waiting.length },
              { label: "To be paid", value: rm(toBePaid) },
            ]}
          />
          <div className="hidden sm:block">
          <StatGrid cols={3}>
            <Stat label="Outstanding" value={rm(outstanding)} hint="Paid to you, not yet settled with claims" tone={outstanding > 0 ? "attention" : "default"} icon={Wallet} />
            <Stat label="Waiting for approval" value={waiting.length} hint={waiting.length ? rm(round2(waiting.reduce((a, r) => a + r.amount, 0))) : "Nothing waiting"} icon={Hourglass} />
            <Stat label="Approved, to be paid" value={rm(toBePaid)} hint="Paid by finance" icon={Banknote} />
          </StatGrid>
          </div>

          <Card title="Advances" description={`${rows.length} request${rows.length === 1 ? "" : "s"}, newest first`} flush>
            <DesktopOnly>
              <Table
                head={[
                  "Request",
                  { label: "Job code", className: "hidden md:table-cell" },
                  "Status",
                  { label: "Paid", className: "hidden lg:table-cell" },
                  { label: "Amount", align: "right" },
                  { label: "Settled", align: "right" },
                ]}
              >
                {rows.map((r) => (
                  <tr key={r.id}>
                    <Td className="max-w-md">
                      <CellText primary={r.reason} secondary={`Requested ${fmtTimestamp(r.createdAt)}`} />
                      {r.approverComment ? <div className="mt-1 text-xs text-slate-600"><span className="font-medium">Approver:</span> {r.approverComment}</div> : null}
                    </Td>
                    <Td className="hidden whitespace-nowrap text-slate-700 md:table-cell">{r.jobCodeId ? jobs.get(r.jobCodeId)?.code : <span className="text-slate-400">–</span>}</Td>
                    <Td>{badge(r.status)}</Td>
                    <Td className="hidden whitespace-nowrap lg:table-cell">
                      {r.paidDate ? (
                        <>
                          <div className="text-slate-700">{fmtDate(r.paidDate)}</div>
                          {r.paymentRef ? <div className="mt-0.5 text-xs text-slate-500">Ref {r.paymentRef}</div> : null}
                        </>
                      ) : (
                        <span className="text-slate-400">–</span>
                      )}
                    </Td>
                    <Td num className="font-medium text-slate-900">{rm(r.amount)}</Td>
                    <Td num className="text-slate-600">{rm(r.amountSettled)}</Td>
                  </tr>
                ))}
              </Table>
            </DesktopOnly>
            <MobileList>
              {rows.map((r) => (
                <MobileItem
                  key={r.id}
                  primary={r.reason}
                  secondary={[`Requested ${fmtTimestamp(r.createdAt)}`, r.jobCodeId ? jobs.get(r.jobCodeId)?.code : null, r.paidDate ? `Paid ${fmtDate(r.paidDate)}` : null].filter(Boolean).join(" · ")}
                  right={rm(r.amount)}
                  rightSub={r.amountSettled ? `${rm(r.amountSettled)} settled` : undefined}
                  meta={badge(r.status)}
                />
              ))}
            </MobileList>
          </Card>
        </>
      ) : null}

      <form action={requestAdvance} id="request" className="scroll-mt-6">
        <Card
          title="Request an advance"
          description={rows.length ? "Your line manager is notified straight away." : "You have not asked for any advances yet. Need cash before a field trip? Your line manager approves it and finance pays it."}
          footer={<Button type="submit">Request advance</Button>}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Amount (RM)" required>
              <Input type="number" name="amount" step="0.01" min="0.01" max="100000" placeholder="0.00" required className="num" />
            </Field>
            <Field label="Job code" hint="Optional.">
              <Select name="jobCodeId" defaultValue="">
                <option value="">None</option>
                {mine.map((j) => (<option key={j.id} value={j.id}>{j.code} · {j.name}</option>))}
              </Select>
            </Field>
            <Field label="Reason" required className="sm:col-span-2">
              <Textarea name="reason" rows={2} maxLength={1000} required placeholder="e.g. Fieldwork in Kota Kinabalu, 3 nights hotel and transport" />
            </Field>
          </div>
        </Card>
      </form>
    </div>
  );
}
