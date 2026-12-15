import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { getDb } from "@/db";
import { ReceiptPreview } from "../_components/ReceiptPreview";
import { attachments, categorySubtypes, claims, expenseCategories, jobCodes } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { jobPhase, myJobCodes } from "@/lib/jobcodes";
import { principalsFor } from "@/lib/claims/access";
import { claimTargets, defaultTarget, kindFor, parseTarget, tollEntries } from "@/lib/claims/inbox";
import { matchTollToVisits } from "@/lib/claims/rule-checks";
import { visitDaysFor } from "@/lib/claims/trips";
import { readingProvider } from "@/lib/claims/reading-provider";
import { storedReading } from "@/lib/claims/receipt-reading";
import { fmtDate, today } from "@/lib/dates";
import { fmtTimestamp } from "@/lib/timestamps";
import { rm } from "@/lib/money";
import { Archive, FileText, Inbox as InboxIcon, Plus, RefreshCw } from "lucide-react";
import { Badge, Button, Card, Field, Input, EmptyState, KeyValues, LinkButton, Notice, PageHeader, SectionTitle, Select } from "@/components/ui";
import { DateInput } from "@/components/DateInput";
import { addTollLines, addToClaim, readAgain, setAside } from "./actions";
import { InboxUpload } from "./InboxUpload";
import { BulkAdd } from "./BulkAdd";
import { WorkingButton } from "@/components/WorkingButton";

const money = (n: number | null | undefined, cur: string | null | undefined) => (n == null ? "–" : !cur || cur.toUpperCase() === "MYR" ? rm(n) : `${cur} ${n.toFixed(2)}`);
const TYPE_LABEL: Record<string, string> = {
  receipt: "Receipt",
  invoice: "Invoice",
  toll_statement: "Toll statement",
  ewallet_statement: "E-wallet statement",
  card_statement: "Card statement",
  hotel_folio: "Hotel bill",
  boarding_pass: "Boarding pass",
  not_an_expense: "Not an expense",
  other: "Other document",
};

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const user = await requireUser();
  const db = await getDb();
  const sp = await searchParams;
  const docs = await db
    .select()
    .from(attachments)
    .where(and(eq(attachments.uploaderId, user.id), eq(attachments.status, "unsorted"), isNull(attachments.claimId)))
    .orderBy(desc(attachments.createdAt));
  const provider = await readingProvider(db);

  const principalIds = (await principalsFor(db, user.id)).map((p) => p.id);
  const editable = await db
    .select()
    .from(claims)
    .where(and(inArray(claims.status, ["draft", "returned"]), or(eq(claims.claimantId, user.id), and(eq(claims.preparedById, user.id), inArray(claims.claimantId, principalIds.length ? principalIds : [0])))))
    .orderBy(desc(claims.id));
  const jobIds = [...new Set(editable.map((c) => c.jobCodeId).filter((x): x is number => !!x))];
  const jobMap = new Map((jobIds.length ? await db.select().from(jobCodes).where(inArray(jobCodes.id, jobIds)) : []).map((j) => [j.id, j]));
  const openJobs = (await myJobCodes(db, user.id)).filter((j) => ["active", "buffer"].includes(jobPhase(j)));
  const claimRows = editable.map((c) => ({ id: c.id, claimNo: c.claimNo, title: c.title, jobCodeId: c.jobCodeId, jobCode: c.jobCodeId ? (jobMap.get(c.jobCodeId)?.code ?? null) : null }));

  const cats = (await db.select().from(expenseCategories).where(and(eq(expenseCategories.active, true), eq(expenseCategories.unit, "amount"))).orderBy(asc(expenseCategories.sortOrder)));
  const subs = await db.select().from(categorySubtypes).where(eq(categorySubtypes.active, true)).orderBy(asc(categorySubtypes.sortOrder));
  const catOptions = cats.flatMap((c) => {
    const own = subs.filter((s) => s.categoryId === c.id);
    return own.length
      ? own.map((s) => ({ value: `${c.id}:${s.id}`, label: `${c.name} · ${s.name}`, kind: c.kind, catId: c.id, subName: s.name }))
      : [{ value: String(c.id), label: c.name, kind: c.kind, catId: c.id, subName: null as string | null }];
  });
  const tollCat = cats.find((c) => c.isToll);
  const t = today();
  const visitCache = new Map<number, Awaited<ReturnType<typeof visitDaysFor>>>();
  if (docs.some((d) => tollEntries(storedReading(d.extracted).facts?.entries).length)) {
    for (const id of new Set([...jobIds, ...openJobs.map((j) => j.id)])) visitCache.set(id, await visitDaysFor(db, user.id, id));
  }

  // Bulk add: which documents can be selected (statements have their own "Add toll lines" flow), and the claims to offer.
  const readFacts = docs.map((d) => storedReading(d.extracted).facts);
  const isStatementDoc = (i: number) => tollEntries(readFacts[i]?.entries).length > 0 && !!tollCat;
  const selectable = docs.filter((_, i) => !isStatementDoc(i)).length;
  const codeVotes = new Map<string, number>();
  for (const f of readFacts) if (f?.suggestedJobCode) codeVotes.set(f.suggestedJobCode, (codeVotes.get(f.suggestedJobCode) ?? 0) + 1);
  const topCode = [...codeVotes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const bulkTargets = claimTargets({ kind: openJobs.length ? "project" : "benefit", suggestedJobCode: topCode, claims: claimRows, openJobs: openJobs.map((j) => ({ id: j.id, code: j.code, name: j.name })) });

  return (
    <div>
      <PageHeader
        title="Upload inbox"
        subtitle="Drop in receipts and statements. They are read for you, then you add each one to a claim."
        back={{ href: "/claims", label: "Back to my claims" }}
      />
      {sp.error ? <Notice tone="error">{sp.error}</Notice> : null}
      {sp.notice ? <Notice tone="success">{sp.notice}</Notice> : null}
      {!provider ? (
        <Notice tone="warn" title="Documents are not read automatically yet" action={user.isAdmin ? <LinkButton href="/admin/integrations" size="sm" variant="secondary">Add the Gemini key</LinkButton> : undefined}>
          AI is not set up{user.isAdmin ? "" : " (ask an administrator to add the Gemini key on Admin → Integrations)"}. You can still add documents to a claim and type in the details.
        </Notice>
      ) : null}

      <Card title="Upload documents" description="Receipts, bills, hotel folios, toll and e-wallet statements. PDF or photos.">
        <InboxUpload aiReady={!!provider} />
      </Card>

      {docs.length ? <SectionTitle title={`Waiting to be added (${docs.length})`} description="Check what was read and correct anything that is wrong. Add documents one at a time, or tick several and add them to one claim together." /> : null}
      {/* Always mounted so its progress pop-up stays open after the last document leaves the inbox. */}
      <BulkAdd targets={bulkTargets.map(({ value, label, group }) => ({ value, label, group }))} defaultTarget={defaultTarget(bulkTargets)} selectable={selectable} />
      {docs.length === 0 ? (
        <EmptyState icon={InboxIcon} title="Nothing waiting. Your inbox is clear." action={<LinkButton href="/claims" variant="secondary">Go to my claims</LinkButton>}>
          Upload receipts above and they appear here, ready to add to a claim.
        </EmptyState>
      ) : null}

      {docs.map((d) => {
        const { facts, error } = storedReading(d.extracted);
        const cat = facts?.categoryCode ? cats.find((c) => c.code === facts.categoryCode) : undefined;
        const defaultCat = cat
          ? (catOptions.find((o) => o.catId === cat.id && (o.subName === null || o.subName.toLowerCase() === (facts?.subtypeName ?? "").toLowerCase()))?.value ?? "")
          : "";
        const kind = kindFor(cat?.kind, facts?.suggestedJobCode ?? null);
        const targets = claimTargets({ kind, suggestedJobCode: facts?.suggestedJobCode ?? null, claims: claimRows, openJobs: openJobs.map((j) => ({ id: j.id, code: j.code, name: j.name })) });
        const job = facts?.suggestedJobCode ? openJobs.find((j) => j.code === facts.suggestedJobCode) : undefined;
        const toll = tollEntries(facts?.entries);
        const isStatement = toll.length > 0 && !!tollCat;
        const noJobs = openJobs.length === 0 && kind !== "benefit";
        const isImage = !!d.mime && ["image/jpeg", "image/png", "image/webp"].includes(d.mime);
        // Toll statements: which entries match a day the person visited a client site on the chosen job?
        const parsed = parseTarget(defaultTarget(targets));
        const tollJobId = parsed?.type === "claim" ? (claimRows.find((c) => c.id === parsed.claimId)?.jobCodeId ?? null) : parsed?.type === "new-project" ? parsed.jobCodeId : null;
        let tollMatches: ReturnType<typeof matchTollToVisits> = [];
        let tollJobCode: string | null = null;
        if (isStatement && tollJobId) {
          tollJobCode = openJobs.find((j) => j.id === tollJobId)?.code ?? jobMap.get(tollJobId)?.code ?? null;
          tollMatches = matchTollToVisits(toll, visitCache.get(tollJobId) ?? [], fmtDate);
        }
        const mismatch = facts && !facts.total && !isStatement;
        return (
          <section key={d.id} className="mb-5 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-card lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
            <div className="min-w-0 p-4 sm:p-5">
              <div className="flex gap-4">
                {!isStatement ? (
                  <input
                    type="checkbox"
                    data-bulk-doc={d.id}
                    data-bulk-name={d.fileName}
                    aria-label={`Select ${d.fileName}`}
                    className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  />
                ) : (
                  <span className="w-4 shrink-0" aria-hidden="true" />
                )}
                <ReceiptPreview id={d.id} fileName={d.fileName} mime={d.mime} className="block shrink-0 rounded-lg">
                  {isImage ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`/api/files/${d.id}`} alt="" className="h-24 w-[4.5rem] rounded-lg border border-slate-200 object-cover sm:h-32 sm:w-24" />
                  ) : (
                    <span className="flex h-24 w-[4.5rem] flex-col items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-400 sm:h-32 sm:w-24">
                      <FileText className="h-7 w-7" strokeWidth={1.5} aria-hidden="true" />
                      <span className="mt-1 text-[11px] font-medium text-slate-500">{d.mime === "application/pdf" ? "PDF" : "File"}</span>
                    </span>
                  )}
                </ReceiptPreview>
                <div className="min-w-0 flex-1">
                  <ReceiptPreview id={d.id} fileName={d.fileName} mime={d.mime} className="block max-w-full truncate text-sm font-semibold text-slate-900 hover:text-brand-700 hover:underline">{d.fileName}</ReceiptPreview>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    {facts?.documentType ? <Badge color={facts.documentType === "not_an_expense" ? "amber" : "gray"}>{TYPE_LABEL[facts.documentType] ?? "Document"}</Badge> : null}
                    {!facts && !error ? <Badge color="amber" dot>Not read yet</Badge> : null}
                    {error ? <Badge color="amber" dot>Couldn&apos;t read</Badge> : null}
                    <span>Uploaded {fmtTimestamp(d.createdAt)}</span>
                  </div>
                  <div className="-ml-2.5 mt-2 flex flex-wrap items-center gap-1">
                    {provider ? (
                      <form action={readAgain}>
                        <input type="hidden" name="attachmentId" value={d.id} />
                        {facts || error ? (
                          <WorkingButton working="Reading the document with AI…" size="sm" variant="ghost"><RefreshCw className="h-4 w-4" aria-hidden="true" />Read again</WorkingButton>
                        ) : (
                          <WorkingButton working="Reading the document with AI…" size="sm" variant="secondary" className="ml-2.5">Read now</WorkingButton>
                        )}
                      </form>
                    ) : null}
                    <form action={setAside}>
                      <input type="hidden" name="attachmentId" value={d.id} />
                      <button type="submit" className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800" title="Remove from the inbox without adding it to a claim">
                        <Archive className="h-4 w-4" aria-hidden="true" /> Set aside
                      </button>
                    </form>
                  </div>
                </div>
              </div>

              <div className="mt-4">
                {error ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm">
                    <p className="font-medium text-amber-900">Couldn&apos;t read this document</p>
                    <p className="mt-0.5 text-xs text-amber-800">{error} Type in the details yourself, or try reading it again.</p>
                  </div>
                ) : facts ? (
                  <KeyValues
                    cols={2}
                    items={[
                      { label: "Supplier", value: facts.supplier ?? "–" },
                      { label: "Amount", value: <span className="num font-medium">{money(facts.total, facts.currency)}</span> },
                      { label: "Date", value: facts.date ? fmtDate(facts.date) : "–" },
                      { label: "Suggested category", value: cat ? `${cat.name}${facts.subtypeName ? ` · ${facts.subtypeName}` : ""}` : "–" },
                      { label: "Job code", value: job ? `${job.code} · ${job.name}` : "–" },
                      { label: "Confidence", value: facts.confidence == null ? "–" : `${Math.round(facts.confidence * 100)}%` },
                      facts.description ? { label: "What it is", value: facts.description } : null,
                    ]}
                  />
                ) : provider ? (
                  <p className="text-sm text-slate-600">Not read yet. Press <strong className="font-medium text-slate-800">Read now</strong> to read it with AI, or type the details yourself.</p>
                ) : (
                  <p className="text-sm text-slate-600">Not read, because AI is not set up. Type the details yourself.</p>
                )}
                {facts?.documentType === "not_an_expense" ? <p className="mt-3 text-sm text-amber-800">This does not look like an expense document. You can still add it if it is.</p> : null}
                {mismatch && facts?.documentType !== "not_an_expense" ? <p className="mt-3 text-sm text-slate-600">No total was found; please type the amount.</p> : null}
                {noJobs ? (
                  <Notice tone="warn" className="!mb-0 mt-3">
                    You have no open job codes, so this cannot be claimed as a project expense. Ask your engagement lead to add you to a job code, or choose a staff-benefit category (medical, phone and so on).
                  </Notice>
                ) : null}
              </div>
            </div>

            <form id={`add-doc-${d.id}`} action={addToClaim} className="min-w-0 border-t border-slate-100 bg-slate-50/60 px-4 py-4 sm:px-5 lg:border-l lg:border-t-0">
              <input type="hidden" name="attachmentId" value={d.id} />
              {isStatement ? (
                <div className="mb-4 text-sm text-slate-700">
                  <p>
                    Found <strong>{toll.length}</strong> toll/parking charge{toll.length === 1 ? "" : "s"} totalling <strong className="num">{rm(toll.reduce((a, e) => a + e.amount, 0))}</strong>
                    {toll.length ? ` (${fmtDate(toll[0].date)} to ${fmtDate(toll[toll.length - 1].date)})` : ""}. Charges already on your claims are skipped.
                  </p>
                  {tollMatches.length ? (
                    <div className="mt-3">
                      <div className="text-xs font-medium text-slate-500">Compared with your site visits{tollJobCode ? ` on ${tollJobCode}` : ""}</div>
                      <ul className="mt-1.5 divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
                        {tollMatches.slice(0, 12).map((m, i) => (
                          <li key={i} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-xs">
                            <span className="min-w-0">{fmtDate(m.date)} · {m.label}</span>
                            <span className="flex items-center gap-2">
                              <span className="num">{rm(m.amount)}</span>
                              <Badge color={m.matched ? "green" : "amber"}>{m.matched ? "Visit found" : "No visit"}</Badge>
                            </span>
                          </li>
                        ))}
                      </ul>
                      {tollMatches.length > 12 ? <p className="mt-1 text-xs text-slate-500">and {tollMatches.length - 12} more</p> : null}
                      {tollMatches.some((m) => !m.matched) ? <p className="mt-1 text-xs text-amber-800">Charges with no visit that day are still added, but the approver will see a note.</p> : null}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="mb-4 grid gap-4 sm:grid-cols-2">
                  <Field label="Category" required className="sm:col-span-2">
                    <Select name="category" defaultValue={defaultCat} required>
                      <option value="">Choose…</option>
                      <optgroup label="Project expenses">{catOptions.filter((o) => o.kind === "project").map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</optgroup>
                      <optgroup label="Staff benefits">{catOptions.filter((o) => o.kind === "benefit").map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</optgroup>
                    </Select>
                  </Field>
                  <Field label="Date" required>
                    <DateInput name="date" defaultValue={facts?.date && facts.date <= t ? facts.date : ""} max={t} required />
                  </Field>
                  <Field label="Amount" required>
                    <div className="flex gap-2">
                      <div className="min-w-0 flex-1">
                        <Input type="number" name="amount" step="0.01" min="0.01" placeholder="0.00" defaultValue={facts?.total != null ? facts.total.toFixed(2) : ""} required className="num" />
                      </div>
                      <div className="w-20 shrink-0">
                        <Input name="currency" aria-label="Currency" defaultValue={facts?.currency ?? "MYR"} maxLength={3} className="text-center uppercase" />
                      </div>
                    </div>
                  </Field>
                  <Field label="Description">
                    <Input name="description" defaultValue={facts?.description ?? facts?.supplier ?? ""} maxLength={1000} placeholder="What was it for?" />
                  </Field>
                  <Field label="Rate to RM" hint="Only if the currency is not MYR.">
                    <Input type="number" name="fxRate" step="0.0001" min="0.0001" />
                  </Field>
                </div>
              )}
              <div className="flex flex-wrap items-end gap-3">
                <Field label="Add to" className="min-w-0 flex-1 basis-64">
                  <Select name="target" defaultValue={defaultTarget(targets)} required>
                    <optgroup label="Your draft and returned claims">
                      {targets.filter((x) => x.group === "existing").map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
                    </optgroup>
                    <optgroup label="Start a new claim">
                      {targets.filter((x) => x.group === "new").map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
                    </optgroup>
                  </Select>
                </Field>
                {isStatement ? <Button type="submit" formAction={addTollLines} icon={Plus}>Add toll lines</Button> : <Button type="submit" icon={Plus}>Add to claim</Button>}
              </div>
            </form>
          </section>
        );
      })}
    </div>
  );
}
