import { desc } from "drizzle-orm";
import { BookOpenCheck, Download, Undo2 } from "lucide-react";
import { getDb } from "@/db";
import { exportBatches } from "@/db/schema";
import { requireFinance } from "@/lib/auth";
import { fmtDate, today } from "@/lib/dates";
import { fmtTimestamp } from "@/lib/timestamps";
import { rm, round2, sum } from "@/lib/money";
import { getSetting } from "@/lib/settings";
import { glCandidates } from "@/lib/finance/gl";
import { userNames } from "@/lib/finance/common";
import { plural } from "@/lib/finance/display";
import { reversalRows } from "@/lib/finance/reversal";
import { DateInput } from "@/components/DateInput";
import { WorkingButton } from "@/components/WorkingButton";
import { Badge, Button, Card, CellText, EmptyState, Field, LinkButton, Notice, PageHeader, Stat, StatGrid, Table, Tabs, Td } from "@/components/ui";
import { PayrollJournals } from "./_components/PayrollJournals";
import { createExport, queueReversals } from "./actions";

const R = (label: string, className?: string) => ({ label, align: "right" as const, className });

function Gl({ code }: { code: string | null }) {
  return code ? <span className="num rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-800 ring-1 ring-inset ring-slate-200">{code}</span> : <span className="text-slate-400">–</span>;
}

export default async function GlExport({ searchParams }: { searchParams: Promise<{ error?: string; exported?: string; queued?: string; tab?: string; configured?: string }> }) {
  await requireFinance();
  const sp = await searchParams;
  const db = await getDb();
  const { ok, blocking } = await glCandidates(db);
  const reversals = await reversalRows(db);
  const pending = reversals.filter((r) => r.queued);
  const toQueue = reversals.filter((r) => !r.queued);
  const batches = await db.select().from(exportBatches).orderBy(desc(exportBatches.id));
  const names = await userNames(db);
  const payable = String(await getSetting(db, "payable_gl_code"));
  const attention = toQueue.length + blocking.length;
  const tab = sp.tab === "attention" || sp.tab === "history" || sp.tab === "payroll" ? sp.tab : "ready";
  const okTotal = sum(ok.map((l) => l.amount));
  const revTotal = sum(pending.map((r) => r.amount));
  const net = round2(okTotal + revTotal);
  const exported = sp.exported ? batches.find((b) => String(b.id) === sp.exported) : undefined;
  const canExport = ok.length > 0 || pending.length > 0;

  return (
    <div>
      <PageHeader title="GL export" subtitle="Create separate journals for approved expenses and confirmed staff payments." />
      {sp.error ? <Notice tone="error" title="The journal file was not created">{sp.error}</Notice> : null}
      {sp.exported ? (
        <Notice
          tone="success"
          title={exported ? `Journal ${exported.batchNo} created` : "Journal file created"}
          action={
            <LinkButton size="sm" variant="secondary" icon={Download} href={`/finance/gl-export/${sp.exported}`}>
              Download journal file
            </LinkButton>
          }
        >
          {exported ? `${plural(exported.lineCount, "line")}, net ${rm(exported.total)}. Posting date ${fmtDate(exported.postingDate)}. Exported ${fmtTimestamp(exported.createdAt)}.` : "Import the file into the accounting system."}
        </Notice>
      ) : null}
      {sp.queued ? <Notice tone="success">{plural(Number(sp.queued) || 0, "reversal line")} will be included in the next journal.</Notice> : null}

      <StatGrid cols={4}>
        <Stat label="Lines ready to export" value={ok.length} hint={rm(okTotal)} href={tab !== "ready" ? "/finance/gl-export" : undefined} />
        <Stat label="Reversals in the next journal" value={pending.length} hint={pending.length ? `${rm(-revTotal)} in credits` : "None queued"} />
        <Stat label="Need attention" value={attention} tone={attention ? "attention" : "default"} hint={attention ? "Blocked or awaiting reversal" : "Nothing blocked"} href={attention ? "/finance/gl-export?tab=attention" : undefined} />
        <Stat label="Last journal" value={batches[0] ? batches[0].batchNo : "–"} hint={batches[0] ? `Exported ${fmtTimestamp(batches[0].createdAt)}` : "No exports yet"} />
      </StatGrid>

      {attention && tab !== "attention" ? (
        <Notice
          tone="warn"
          title={`${plural(attention, "line needs", "lines need")} attention`}
          action={<LinkButton size="sm" variant="secondary" href="/finance/gl-export?tab=attention">Review</LinkButton>}
        >
          {blocking.length ? `${plural(blocking.length, "line is", "lines are")} left out until the GL account is fixed. ` : ""}
          {toQueue.length ? `${plural(toQueue.length, "exported line has", "exported lines have")} changed and need a reversal.` : ""}
        </Notice>
      ) : null}

      <Tabs
        active={tab}
        items={[
          { key: "ready", label: "Next journal", href: "/finance/gl-export", count: ok.length + pending.length },
          { key: "attention", label: "Needs attention", href: "/finance/gl-export?tab=attention", count: attention },
          { key: "payroll", label: "Payroll payments", href: "/finance/gl-export?tab=payroll" },
          { key: "history", label: "Previous journals", href: "/finance/gl-export?tab=history", count: batches.length },
        ]}
      />

      {tab === "payroll" ? <PayrollJournals configured={sp.configured === "1"} /> : null}

      {tab === "ready" ? (
        <>
          {canExport ? (
          <form action={createExport}>
            <Card
              title="Create the journal file"
              description="A CSV journal, balanced and ready to import."
              footer={
                canExport ? (
                  <>
                    <WorkingButton size="lg" working="Creating journal file…" detail="Building the journal and marking each line as exported.">
                      Create journal file
                    </WorkingButton>
                    <span className="text-sm text-slate-500">
                      {plural(ok.length + pending.length, "line")} · net {rm(net)}
                    </span>
                  </>
                ) : undefined
              }
            >
              <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_14rem]">
                <ol className="space-y-2.5 text-sm text-slate-700">
                  <li className="flex gap-3">
                    <span className="num flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">1</span>
                    <span>Each approved line below is a <strong className="font-medium text-slate-900">debit</strong> to its expense GL account, with the job code as the cost centre.</span>
                  </li>
                  <li className="flex gap-3">
                    <span className="num flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">2</span>
                    <span>
                      Queued reversals are <strong className="font-medium text-slate-900">credits</strong> to the account first used.
                      {pending.length ? ` ${plural(pending.length, "reversal is", "reversals are")} queued (${rm(-revTotal)}).` : " None are queued."}
                    </span>
                  </li>
                  <li className="flex gap-3">
                    <span className="num flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">3</span>
                    <span>
                      One balancing line to staff claims payable <Gl code={payable} /> for the net {rm(net)}. Exported lines are stamped with the batch number so they never go out twice.
                    </span>
                  </li>
                </ol>
                {canExport ? (
                  <Field label="Posting date" required hint="The journal date in the accounting system.">
                    <DateInput name="postingDate" defaultValue={today()} required />
                  </Field>
                ) : (
                  <p className="self-center rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-500">Nothing to export yet. Approved lines appear here.</p>
                )}
              </div>
            </Card>
          </form>
          ) : null}

          <Card flush title="Lines in the next journal" description={ok.length ? `${plural(ok.length, "approved line")} not yet exported.` : undefined}>
            {ok.length || pending.length ? (
              <Table head={["Claim", "GL account", "Description", { label: "Project", className: "hidden lg:table-cell" }, { label: "Staff", className: "hidden xl:table-cell" }, R("Debit"), R("Credit")]}>
                {ok.map((l) => (
                  <tr key={l.lineId}>
                    <Td className="whitespace-nowrap">
                      <CellText primary={l.claimNo} secondary={fmtDate(l.expenseDate)} />
                    </Td>
                    <Td>
                      <Gl code={l.glCode} />
                    </Td>
                    <Td>
                      <div className="text-slate-900">{l.category}</div>
                      {l.description ? <div className="mt-0.5 max-w-xs truncate text-xs text-slate-500">{l.description}</div> : null}
                    </Td>
                    <Td className="hidden whitespace-nowrap lg:table-cell">{l.jobCode ?? <span className="text-slate-400">–</span>}</Td>
                    <Td className="hidden xl:table-cell">{l.staff}</Td>
                    <Td num>{rm(l.amount)}</Td>
                    <Td num className="text-slate-300">–</Td>
                  </tr>
                ))}
                {pending.map((r) => (
                  <tr key={`r${r.lineId}`} className="bg-amber-50/40">
                    <Td className="whitespace-nowrap">
                      <CellText primary={r.claimNo} secondary={`Reversal, line ${r.lineNo}`} />
                    </Td>
                    <Td>
                      <Gl code={r.glCode} />
                    </Td>
                    <Td className="text-slate-700">{r.reason}</Td>
                    <Td className="hidden lg:table-cell" />
                    <Td className="hidden xl:table-cell" />
                    <Td num className="text-slate-300">–</Td>
                    <Td num>{rm(-r.amount)}</Td>
                  </tr>
                ))}
                <tr className="bg-slate-50/80">
                  <Td className="whitespace-nowrap font-medium text-slate-900">Balancing line</Td>
                  <Td>
                    <Gl code={payable} />
                  </Td>
                  <Td className="text-slate-700">Staff claims payable</Td>
                  <Td className="hidden lg:table-cell" />
                  <Td className="hidden xl:table-cell" />
                  <Td num className="font-medium">{net < 0 ? rm(-net) : <span className="text-slate-300">–</span>}</Td>
                  <Td num className="font-medium">{net >= 0 ? rm(net) : <span className="text-slate-300">–</span>}</Td>
                </tr>
              </Table>
            ) : (
              <div className="p-5">
                <EmptyState icon={BookOpenCheck} title="Everything is exported" action={batches.length ? <LinkButton variant="secondary" href="/finance/gl-export?tab=history">Previous journals</LinkButton> : undefined}>
                  New lines appear here when claims are approved. Previous journals are under the Previous journals tab.
                </EmptyState>
              </div>
            )}
          </Card>
        </>
      ) : tab === "attention" ? (
        <>
          <Card
            flush
            title="Exported lines that changed"
            description="Already exported, but the claim changed since. A reversal (the negative of what was exported, same GL account) goes into the next journal; a line that is still approved is then exported again at its current amount."
            actions={
              toQueue.length > 1 ? (
                <form action={queueReversals}>
                  <input type="hidden" name="all" value="1" />
                  <Button size="sm" variant="secondary" icon={Undo2}>
                    Include all {toQueue.length}
                  </Button>
                </form>
              ) : undefined
            }
          >
            <Table head={["Claim and line", "GL account", "Why", R("Reversal"), ""]} empty="No exported lines have changed.">
              {reversals.map((r) => (
                <tr key={r.lineId}>
                  <Td className="whitespace-nowrap font-medium text-slate-900">
                    {r.claimNo} <span className="font-normal text-slate-500">line {r.lineNo}</span>
                  </Td>
                  <Td>
                    <Gl code={r.glCode} />
                  </Td>
                  <Td className="text-slate-700">{r.reason}</Td>
                  <Td num>{rm(r.amount)}</Td>
                  <Td className="w-px whitespace-nowrap text-right">
                    {r.queued ? (
                      <Badge color="green" dot>
                        In the next journal
                      </Badge>
                    ) : (
                      <form action={queueReversals}>
                        <input type="hidden" name="lineId" value={r.lineId} />
                        <Button size="sm" variant="secondary">
                          Include in next journal
                        </Button>
                      </form>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          </Card>
          <Card
            flush
            title="Blocked lines"
            description="Left out of the export until an administrator fixes their GL account in Categories and GL."
          >
            <Table head={["Claim", "Category", { label: "Staff", className: "hidden lg:table-cell" }, "Problem", R("Amount")]} empty="No blocked lines.">
              {blocking.map((l) => (
                <tr key={l.lineId}>
                  <Td className="whitespace-nowrap">
                    <CellText primary={l.claimNo} secondary={fmtDate(l.expenseDate)} />
                  </Td>
                  <Td>{l.category}</Td>
                  <Td className="hidden lg:table-cell">{l.staff}</Td>
                  <Td>
                    <span className="inline-flex items-start gap-1.5 text-red-700">{l.reason}</span>
                  </Td>
                  <Td num>{rm(l.amount)}</Td>
                </tr>
              ))}
            </Table>
          </Card>
        </>
      ) : tab === "history" ? (
        <Card flush title="Previous journals" description="Download a journal again at any time. Lines in a journal are never exported twice.">
          <Table head={["Batch", "Posting date", R("Lines"), R("Net total"), { label: "Created by", className: "hidden lg:table-cell" }, ""]} empty="No journals yet.">
            {batches.map((b) => (
              <tr key={b.id} className={String(b.id) === sp.exported ? "bg-emerald-50/50" : undefined}>
                <Td className="font-medium text-slate-900">{b.batchNo}</Td>
                <Td className="whitespace-nowrap">{fmtDate(b.postingDate)}</Td>
                <Td num>{b.lineCount}</Td>
                <Td num>{rm(b.total)}</Td>
                <Td className="hidden lg:table-cell">
                  <CellText primary={names.get(b.exportedById) ?? "Unknown"} secondary={fmtTimestamp(b.createdAt)} />
                </Td>
                <Td className="w-px text-right">
                  <LinkButton size="sm" variant="secondary" icon={Download} href={`/finance/gl-export/${b.id}`}>
                    Download
                  </LinkButton>
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
      ) : null}
    </div>
  );
}
