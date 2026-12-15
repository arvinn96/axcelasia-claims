import type { ReactNode } from "react";
import { notFound, redirect } from "next/navigation";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { Briefcase, CalendarDays, HeartPulse, CircleCheck, FileText, Inbox as InboxIcon, MapPin, Paperclip, Pencil, Plus, RefreshCw, Trash2, TriangleAlert, Upload, User as UserIcon } from "lucide-react";
import { getDb } from "@/db";
import { approvals, attachments, categorySubtypes, checks, claimLines, claims, clientSites, expenseCategories, jobCodes, users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { logView } from "@/lib/views";
import { geminiReady } from "@/lib/google/gemini";
import { canViewClaim } from "@/lib/approvers";
import { canSeeJob, closeDate, jobPhase } from "@/lib/jobcodes";
import { today, fmtDate } from "@/lib/dates";
import { fmtTimestamp } from "@/lib/timestamps";
import { num, rm } from "@/lib/money";
import { Badge, Button, Card, CheckBadge, ClaimStatusBadge, Disclosure, Input, LinkButton, Notice, PageHeader, cx } from "@/components/ui";
import { canEditClaim } from "@/lib/claims/access";
import { parseId } from "@/lib/claims/validate";
import { FileDrop } from "@/components/FileDrop";
import { WorkingButton } from "@/components/WorkingButton";
import { readingProvider } from "@/lib/claims/reading-provider";
import { storedReading } from "@/lib/claims/receipt-reading";
import { ClaimSteps, claimStep } from "../_components/ClaimSteps";
import { ReceiptPreview } from "../_components/ReceiptPreview";
import { LineForm, type CatOption, type LinePrefill } from "../_components/LineForm";
import { readAgain } from "../inbox/actions";
import { addLine, addReceipts, deleteLine, recheckClaim, submitClaimAction, updateLine, updateTitle } from "../actions";
import { addClaimDocument, moveClaimDocumentToInbox, rereadClaimDocument } from "./upload-actions";
import { ClaimUpload } from "./ClaimUpload";
import { NeedsBulk } from "./NeedsBulk";
import { DateInput } from "@/components/DateInput";
import { autoFieldsFor } from "@/lib/claims/add-document";
import { lineWindow } from "@/lib/claims/checks";
import { Field, Select } from "@/components/ui";

const arr = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const ACTION_LABEL: Record<string, string> = {
  submit: "Submitted",
  approve: "Approved",
  return: "Returned to claimant",
  reject: "Rejected",
  adjust: "Amount adjusted",
  processed: "Marked as paid",
  unprocess: "Payment status undone",
  recommend: "Recommended by approver",
};
const IMAGE = ["image/jpeg", "image/png", "image/webp"];
const RANK = { red: 0, amber: 1, green: 2 } as const;

type Check = typeof checks.$inferSelect;
type Att = typeof attachments.$inferSelect;

/** A small pill-shaped summary that opens in place (native <details>, no script). Takes a full row when open. */
function Reveal({ summary, children, className, tone = "default" }: { summary: ReactNode; children: ReactNode; className?: string; tone?: "default" | "danger" | "muted" }) {
  return (
    <details className={cx("group/rv open:basis-full", className)}>
      <summary
        className={cx(
          "inline-flex cursor-pointer select-none items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium",
          tone === "danger" ? "text-slate-500 hover:bg-red-50 hover:text-red-700" : tone === "muted" ? "text-slate-500 hover:bg-slate-100 hover:text-slate-800" : "text-brand-700 hover:bg-brand-50",
        )}
      >
        {summary}
      </summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}

function CheckList({ items }: { items: Check[] }) {
  return (
    <ul className="space-y-1.5">
      {items.map((c) => (
        <li key={c.id} className="flex items-start gap-2 text-sm">
          <CheckBadge result={c.result} />
          <span className="min-w-0 text-slate-700">
            {c.message}
            {c.source === "ai" ? <span className="ml-1 text-xs text-slate-400">(AI{c.clauseRef ? `, clause ${c.clauseRef}` : ""})</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

function ReceiptChip({ a, editable, canRead }: { a: Att; editable: boolean; canRead: boolean }) {
  const { facts, error } = storedReading(a.extracted);
  const read = facts
    ? [facts.supplier, facts.total == null ? null : facts.currency && facts.currency !== "MYR" ? `${facts.currency} ${facts.total.toFixed(2)}` : rm(facts.total), facts.date ? fmtDate(facts.date) : null].filter(Boolean).join(" · ")
    : "";
  return (
    <div className="inline-flex max-w-full items-center gap-1.5">
      <ReceiptPreview
        id={a.id}
        fileName={a.fileName}
        mime={a.mime}
        label={`Receipt attached, preview ${a.fileName}`}
        className="inline-flex min-w-0 max-w-full items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50/60 py-0.5 pl-0.5 pr-2 text-xs text-emerald-900 hover:border-emerald-300 hover:bg-emerald-50"
      >
        {a.mime && IMAGE.includes(a.mime) ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/files/${a.id}`} alt="" className="h-6 w-6 shrink-0 rounded object-cover ring-1 ring-emerald-200" />
        ) : (
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-white ring-1 ring-emerald-200">
            <FileText className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
          </span>
        )}
        <span className="font-medium">Receipt attached</span>
        <span className="truncate text-emerald-800/80">{read || a.fileName}</span>
      </ReceiptPreview>
      {error ? <span className="whitespace-nowrap text-xs text-amber-800">Couldn&apos;t read</span> : null}
      {editable && (error || (!facts && canRead)) ? (
        <form action={readAgain}>
          <input type="hidden" name="attachmentId" value={a.id} />
          <WorkingButton working="Reading the document with AI…" variant="ghost" size="sm" className="!h-7 !px-2 !text-xs">
            {facts ? "Read again" : "Read now"}
          </WorkingButton>
        </form>
      ) : null}
    </div>
  );
}

export default async function ClaimPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const db = await getDb();
  const id = parseId((await params).id);
  if (!id) notFound();
  const sp = await searchParams;
  const [claim] = await db.select().from(claims).where(eq(claims.id, id));
  if (!claim) notFound();
  if (!(await canViewClaim(db, user, claim))) redirect("/forbidden");
  await logView(db, user.id, "claim", claim.id);

  const [claimant] = await db.select().from(users).where(eq(users.id, claim.claimantId));
  const preparer = claim.preparedById ? (await db.select().from(users).where(eq(users.id, claim.preparedById)))[0] : null;
  const [job] = claim.jobCodeId ? await db.select().from(jobCodes).where(eq(jobCodes.id, claim.jobCodeId)) : [];
  const seeJob = job ? await canSeeJob(db, user, job) : true;
  const editable = await canEditClaim(db, user, claim);
  const decided = ["approved", "rejected", "returned", "processed"].includes(claim.status);

  const lines = await db.select().from(claimLines).where(eq(claimLines.claimId, id)).orderBy(asc(claimLines.expenseDate), asc(claimLines.id));
  const editId = editable && typeof sp.editLine === "string" ? parseId(sp.editLine) : null;
  const editing = editId ? lines.find((line) => line.id === editId) : undefined;
  const cats = await db.select().from(expenseCategories).orderBy(asc(expenseCategories.sortOrder));
  const catMap = new Map(cats.map((c) => [c.id, c]));
  const subs = await db.select().from(categorySubtypes).orderBy(asc(categorySubtypes.sortOrder));
  const subMap = new Map(subs.map((s) => [s.id, s]));
  const atts = await db.select().from(attachments).where(and(eq(attachments.claimId, id), eq(attachments.status, "linked")));
  const chk = await db.select().from(checks).where(eq(checks.claimId, id)).orderBy(asc(checks.id));
  const history = await db
    .select({ a: approvals, name: users.name })
    .from(approvals)
    .innerJoin(users, eq(users.id, approvals.actorId))
    .where(eq(approvals.claimId, id))
    .orderBy(asc(approvals.createdAt), asc(approvals.id));
  const sites = job ? await db.select().from(clientSites).where(eq(clientSites.jobCodeId, job.id)) : [];

  const decisionComment = [...history].reverse().find((h) => h.a.action === "return" || h.a.action === "reject");
  const paymentRecordedAt = claim.status === "processed" ? history.findLast((h) => h.a.action === "processed")?.a.createdAt : undefined;
  const lastSubmission = history.findLast((h) => h.a.action === "submit");
  const resubmitted = lastSubmission && history.some((h) => h.a.action === "return" && h.a.id < lastSubmission.a.id);
  const claimChecks = chk.filter((c) => c.claimLineId === null);
  const claimIssues = claimChecks.filter((c) => c.result !== "green").sort((a, b) => RANK[a.result] - RANK[b.result]);

  const categoriesFor = (current?: typeof editing): CatOption[] => cats
    .filter((c) => (c.active || c.id === current?.categoryId) && c.kind === (claim.jobCodeId ? "project" : "benefit"))
    .map((c) => ({
      id: c.id,
      name: c.name,
      unit: c.unit,
      isMileage: c.isMileage,
      needsReceipt: c.needsReceipt,
      code: c.code,
      subtypes: subs.filter((s) => s.categoryId === c.id && (s.active || s.id === current?.subtypeId)).map((s) => ({ id: s.id, name: s.name })),
    }));
  const formCats = categoriesFor();
  const siteOptions = sites.map((s) => ({ id: s.id, label: s.label, km: s.returnKmFromOffice }));
  const provider = await readingProvider(db);
  const aiReady = await geminiReady(db);
  const billable = !!job && job.billable && job.billingBasis !== "not_billable";

  // Documents waiting in the user's inbox that were read: "Fill from a document".
  let inboxDocs: Array<{ id: number; fileName: string; label: string; prefill: LinePrefill }> = [];
  if (editable) {
    const mine = await db.select().from(attachments).where(and(eq(attachments.uploaderId, user.id), eq(attachments.status, "unsorted"), isNull(attachments.claimId)));
    for (const a of mine) {
      const f = storedReading(a.extracted).facts;
      if (!f || f.total == null || (f.entries?.length ?? 0) > 0) continue;
      const cat = f.categoryCode ? formCats.find((c) => c.code === f.categoryCode) : undefined;
      const sub = cat && f.subtypeName ? cat.subtypes.find((x) => x.name.toLowerCase() === f.subtypeName!.toLowerCase()) : undefined;
      inboxDocs.push({
        id: a.id,
        fileName: a.fileName,
        label: `${f.supplier ?? a.fileName} · ${f.currency && f.currency !== "MYR" ? `${f.currency} ${f.total.toFixed(2)}` : rm(f.total)}${f.date ? ` · ${fmtDate(f.date)}` : ""}`,
        prefill: { attachmentId: a.id, fileName: a.fileName, categoryId: cat?.id ?? null, subtypeId: sub?.id ?? null, date: f.date, amount: f.total, currency: f.currency, description: f.description ?? f.supplier },
      });
    }
    inboxDocs = inboxDocs.slice(0, 8);
  }
  // Documents uploaded onto this claim that the AI could not turn into a line by itself.
  const pendingRows = editable
    ? await db.select().from(attachments).where(and(eq(attachments.claimId, id), eq(attachments.status, "unsorted"), isNull(attachments.claimLineId))).orderBy(asc(attachments.id))
    : [];
  // Same file uploaded before (by this person), to warn about double claiming.
  const dupRows = pendingRows.length
    ? await db
        .select({ sha: attachments.sha256, id: attachments.id, claimId: attachments.claimId, lineId: attachments.claimLineId, status: attachments.status })
        .from(attachments)
        .where(and(eq(attachments.uploaderId, user.id), inArray(attachments.sha256, pendingRows.map((r) => r.sha256).filter((x): x is string => !!x))))
    : [];
  const dupClaimIds = [...new Set(dupRows.map((d) => d.claimId).filter((x): x is number => !!x && x !== id))];
  const dupClaimNos = new Map(dupClaimIds.length ? (await db.select({ id: claims.id, no: claims.claimNo }).from(claims).where(inArray(claims.id, dupClaimIds))).map((c) => [c.id, c.no]) : []);
  const pending = [];
  for (const a of pendingRows) {
    const { facts, error } = storedReading(a.extracted);
    let reason: string;
    if (error) reason = `Couldn't read it: ${error}`;
    else if (!facts) reason = provider ? "Not read yet. Press Read again, or fill in the details." : "AI reading is not set up. Fill in the details from the document.";
    else {
      const auto = await autoFieldsFor(db, facts, claim);
      if (!auto.ok) reason = auto.reason;
      else if (job && facts.date && !lineWindow(job, claim, facts.date).ok) reason = (lineWindow(job, claim, facts.date) as { reason: string }).reason;
      else reason = "Read fine. Check the details and add it.";
    }
    const others = dupRows.filter((d) => d.sha === a.sha256 && d.id !== a.id);
    const onLine = others.find((d) => d.lineId);
    const dup = onLine
      ? onLine.claimId === id
        ? "Already on this claim"
        : `Already on ${dupClaimNos.get(onLine.claimId!) ?? "another claim"}`
      : others.some((d) => d.claimId === id)
        ? "Uploaded twice to this claim"
        : others.some((d) => d.status === "unsorted")
          ? "Also in your upload inbox"
          : null;
    const cat = facts?.categoryCode ? formCats.find((c) => c.code === facts.categoryCode) : undefined;
    const sub = cat && facts?.subtypeName ? cat.subtypes.find((x) => x.name.toLowerCase() === facts.subtypeName!.toLowerCase()) : undefined;
    pending.push({
      a,
      facts,
      reason,
      ok: reason.startsWith("Read fine"),
      dup,
      catValue: cat ? (sub ? `${cat.id}:${sub.id}` : cat.subtypes.length ? "" : String(cat.id)) : "",
    });
  }
  const catChoices = formCats
    .filter((c) => c.unit === "amount")
    .flatMap((c) => (c.subtypes.length ? c.subtypes.map((s) => ({ value: `${c.id}:${s.id}`, label: `${c.name} · ${s.name}` })) : [{ value: String(c.id), label: c.name }]));

  const fromId = parseId(Array.isArray(sp.from) ? sp.from[0] : sp.from);
  const prefill = fromId ? inboxDocs.find((d) => d.id === fromId)?.prefill : undefined;

  const errors = arr(sp.error);
  const notices = arr(sp.notice);
  const resubmit = claim.status === "returned";
  const submitLabel = resubmit ? "Resubmit" : "Submit for approval";
  const submitForm = (size?: "md" | "lg") => (
    <form action={submitClaimAction}>
      <input type="hidden" name="claimId" value={id} />
      <WorkingButton working="Checking and submitting your claim…" size={size}>{submitLabel}</WorkingButton>
    </form>
  );

  const issuesCount = chk.filter((c) => c.claimLineId !== null && c.result !== "green").length;
  const addCard = editable ? (
    <details key={sp.entry === "manual" ? "manual" : "default"} id="add-expense" open={!!prefill || sp.entry === "manual"} className="group mb-6 scroll-mt-20 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-card">
      <summary className="flex cursor-pointer items-center justify-between gap-3 px-5 py-4 hover:bg-slate-50/70">
        <span className="flex items-center gap-3">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-500"><Pencil className="h-4 w-4" aria-hidden="true" /></span>
          <span>
            <span className="block text-[15px] font-semibold text-slate-900">Enter expense manually</span>
            <span className="block text-sm text-slate-500">Enter the details yourself and attach a receipt if required.</span>
          </span>
        </span>
        <span className="text-slate-400 transition-transform group-open:rotate-90" aria-hidden="true">›</span>
      </summary>
      <div className="border-t border-slate-100 p-5">
      {inboxDocs.length ? (
        <div className="mb-5 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
          <div className="mb-2 flex items-center gap-2 text-sm font-medium text-slate-700">
            <Paperclip className="h-4 w-4 text-slate-400" aria-hidden="true" /> Fill in from a document in your upload inbox
          </div>
          <div className="flex flex-wrap gap-2">
            {inboxDocs.map((d) => (
              <LinkButton key={d.id} href={`/claims/${id}?from=${d.id}#add-expense`} size="sm" variant={prefill?.attachmentId === d.id ? "primary" : "secondary"} className="min-w-0 max-w-full">
                <span className="truncate">{d.label}</span>
              </LinkButton>
            ))}
          </div>
        </div>
      ) : null}
      <LineForm
        key={prefill?.attachmentId ?? "none"}
        prefill={prefill}
        claimId={id}
        categories={formCats}
        sites={siteOptions}
        isJobClaim={!!claim.jobCodeId}
        chargeableDefault={billable}
        canBeChargeable={billable}
        today={today()}
        action={addLine}
      />
      </div>
    </details>
  ) : null;

  const uploadCard = editable ? (
    <Card
      id="upload"
      title={lines.length ? "Upload more receipts" : "Upload receipts"}
      description={provider ? "Upload receipts, invoices and statements. Automatic reading fills in expense details for you to check." : "Upload receipts, invoices or statements, then enter the details for each document."}
      actions={claim.jobCodeId ? <LinkButton href={`/site-visits/new?claim=${id}`} size="sm" variant="secondary" icon={MapPin}>Plan site visits</LinkButton> : null}
      className="scroll-mt-20"
    >
      {job && jobPhase(job) === "buffer" ? (
        <Notice tone="warn" title={`${job.code} ended on ${fmtDate(job.endDate)}`}>
          It is open until {fmtDate(closeDate(job))} only for late submissions, so only expenses dated {fmtDate(job.startDate)} to {fmtDate(job.endDate)} can be added. Put later expenses on a claim for a current job code.
        </Notice>
      ) : null}
      <ClaimUpload claimId={id} aiReady={!!provider} />
    </Card>
  ) : null;

  const needsCard = pending.length ? (
    <Card
      id="needs-details"
      title={`Needs your details (${pending.length})`}
      description="Check the expense details, then add the documents one by one or select several together."
      className="scroll-mt-20"
      flush
    >
      <NeedsBulk claimId={id} total={pending.length} aiReady={!!provider} />
      <ul className="divide-y divide-slate-100">
        {pending.map(({ a, facts, reason, ok, dup, catValue }) => {
          const foreign = !!facts?.currency && facts.currency.toUpperCase() !== "MYR";
          return (
            <li key={a.id} className="px-5 py-4">
              {/* What the document is, and why it needs you */}
              <div className="flex items-start gap-3">
                <input
                  type="checkbox"
                  data-need-doc={a.id}
                  data-need-name={a.fileName}
                  aria-label={`Select ${a.fileName}`}
                  className="mt-2.5 h-4 w-4 shrink-0 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                />
                <ReceiptPreview id={a.id} fileName={a.fileName} mime={a.mime} className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-slate-200 bg-slate-50 hover:border-brand-300">
                  {a.mime?.startsWith("image/") && a.mime !== "image/heic" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`/api/files/${a.id}`} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <FileText className="h-5 w-5 text-slate-400" aria-hidden="true" />
                  )}
                </ReceiptPreview>
                <div className="min-w-0 flex-1">
                  <ReceiptPreview id={a.id} fileName={a.fileName} mime={a.mime} className="block max-w-full truncate text-sm font-medium text-slate-900 hover:text-brand-700">
                    {a.fileName}
                  </ReceiptPreview>
                  <div className={cx("mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs", ok ? "text-slate-500" : "text-amber-800")}>
                    <span className="inline-flex items-start gap-1">
                      {ok ? <CircleCheck className="mt-px h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" /> : <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                      {reason}
                    </span>
                    {dup ? <Badge color="red">{dup}</Badge> : null}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {provider ? (
                    <form action={rereadClaimDocument}>
                      <input type="hidden" name="claimId" value={id} />
                      <input type="hidden" name="attachmentId" value={a.id} />
                      <WorkingButton working="Reading the document with AI…" size="sm" variant="ghost" icon="refresh" title="Read again with AI">
                        <span className="hidden sm:inline">Read again</span>
                      </WorkingButton>
                    </form>
                  ) : null}
                  <form action={moveClaimDocumentToInbox}>
                    <input type="hidden" name="claimId" value={id} />
                    <input type="hidden" name="attachmentId" value={a.id} />
                    <Button size="sm" variant="ghost" icon={InboxIcon} title="Take it off this claim and keep it in your upload inbox">
                      <span className="hidden sm:inline">Move to inbox</span>
                    </Button>
                  </form>
                </div>
              </div>

              {/* The expense details, in one tidy row */}
              <form id={`need-${a.id}`} action={addClaimDocument} className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 sm:pl-[4.25rem] lg:grid-cols-[minmax(0,1.3fr)_9.5rem_8rem_minmax(0,1.7fr)_auto] lg:items-end">
                <input type="hidden" name="claimId" value={id} />
                <input type="hidden" name="attachmentId" value={a.id} />
                <label className="col-span-2 block min-w-0 lg:col-span-1">
                  <span className="mb-1 block text-xs font-medium text-slate-500">Category</span>
                  <Select name="category" defaultValue={catValue} required>
                    <option value="">Choose…</option>
                    {catChoices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </Select>
                </label>
                <label className="block min-w-0">
                  <span className="mb-1 block text-xs font-medium text-slate-500">Date</span>
                  <DateInput name="date" defaultValue={facts?.date ?? ""} max={today()} required />
                </label>
                <label className="block min-w-0">
                  <span className="mb-1 block text-xs font-medium text-slate-500">Amount ({foreign ? facts!.currency!.toUpperCase() : "RM"})</span>
                  <Input name="amount" type="number" step="0.01" min="0.01" inputMode="decimal" className="text-right" defaultValue={facts?.total != null ? facts.total.toFixed(2) : ""} required />
                </label>
                <label className="col-span-2 block min-w-0 lg:col-span-1">
                  <span className="mb-1 block text-xs font-medium text-slate-500">Description</span>
                  <Input name="description" defaultValue={facts?.description ?? facts?.supplier ?? ""} maxLength={300} placeholder="What was it for?" />
                </label>
                <div className="order-last col-span-2 lg:order-none lg:col-span-1">
                  <WorkingButton working="Adding the expense…" size="md" icon="check" className="w-full lg:w-auto">Add</WorkingButton>
                </div>
                {foreign ? (
                  <div className="col-span-2 grid grid-cols-2 gap-3 lg:col-span-5 lg:max-w-md">
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-slate-500">Currency</span>
                      <Input name="currency" defaultValue={facts!.currency!.toUpperCase()} maxLength={3} />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-slate-500">Rate to RM</span>
                      <Input name="fxRate" type="number" step="0.0001" min="0" inputMode="decimal" required />
                    </label>
                  </div>
                ) : (
                  <input type="hidden" name="currency" value="MYR" />
                )}
              </form>
            </li>
          );
        })}
      </ul>
    </Card>
  ) : null;

  return (
    <div>
      <PageHeader
        title={claim.title || claim.claimNo}
        back={{ href: "/claims", label: "Back to my claims" }}
        meta={
          <>
            <ClaimStatusBadge status={claim.status} />
            {claim.title ? <span className="num font-medium text-slate-700">{claim.claimNo}</span> : null}
            <span className="inline-flex min-w-0 items-center gap-1.5">
              {job ? <Briefcase className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" /> : <HeartPulse className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />}
              <span className="truncate">{job ? `${job.code} · ${seeJob ? job.name : job.codeName ?? ""}` : "Staff benefit"}</span>
            </span>
            {claimant && (claimant.id !== user.id || preparer) ? (
              <span className="inline-flex items-center gap-1.5">
                <UserIcon className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                {claimant.name}
                {preparer ? <span className="text-slate-500">(prepared by {preparer.name})</span> : null}
              </span>
            ) : null}
            {claim.submittedAt ? (
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                {resubmitted ? "Resubmitted" : "Submitted"} {fmtTimestamp(resubmitted ? lastSubmission?.a.createdAt : claim.submittedAt)}
              </span>
            ) : <span>Created {fmtTimestamp(claim.createdAt)}</span>}
            {claim.decidedAt && (claim.status === "approved" || claim.status === "processed") ? (
              <span>Approved {fmtTimestamp(claim.decidedAt)}</span>
            ) : null}
          </>
        }
        actions={
          editable ? (
            <>
              <LinkButton href="#upload" variant="secondary" icon={Upload}>Upload receipts</LinkButton>
              <LinkButton href={`/claims/${id}?entry=manual#add-expense`} variant="secondary" icon={Pencil}>Enter expense manually</LinkButton>
              {lines.length ? submitForm() : null}
            </>
          ) : null
        }
      />

      {errors.length && !editing ? (
        <Notice tone="error" title={errors.length > 1 ? "Please fix these before continuing" : undefined}>
          {errors.length > 1 ? (
            <ul className="list-disc space-y-0.5 pl-4">
              {errors.map((e, i) => <li key={i}>{e}</li>)}
            </ul>
          ) : (
            errors[0]
          )}
        </Notice>
      ) : null}
      {notices.map((e, i) => <Notice key={i} tone="success">{e}</Notice>)}
      {(claim.status === "returned" || claim.status === "rejected") && decisionComment ? (
        <Notice tone={claim.status === "rejected" ? "error" : "warn"} title={`${claim.status === "rejected" ? "Rejected" : "Returned"} by ${decisionComment.name} on ${fmtTimestamp(decisionComment.a.createdAt)}`}>
          “{decisionComment.a.comment || "No comment given."}”
          {claim.status === "returned" && editable ? <span className="mt-1 block text-xs">Make the changes asked for below, then resubmit.</span> : null}
        </Notice>
      ) : null}
      {claim.status === "approved" ? (
        <Notice tone="info" title="Awaiting payment">
          An administrator records the payment date and reference here after payment.
        </Notice>
      ) : null}
      {claim.status === "processed" ? (
        <Notice tone="success" title="Paid">
          Payment date {fmtDate(claim.processedAt)}. Payment reference {claim.paymentRef || "–"}.
          {paymentRecordedAt ? <span className="mt-1 block">Recorded {fmtTimestamp(paymentRecordedAt)}</span> : null}
        </Notice>
      ) : null}
      {claimIssues.length ? (
        <Notice tone={claimIssues[0].result === "red" ? "error" : "warn"} title="About the whole claim">
          <div className="mt-1.5"><CheckList items={claimIssues} /></div>
        </Notice>
      ) : null}

      {/* Progress and totals */}
      <section className="mb-6 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-card">
        <div className="border-b border-slate-100 px-3 pb-3 pt-4 sm:px-8">
          <ClaimSteps current={claimStep(claim.status, lines.length > 0)} rejected={claim.status === "rejected"} />
        </div>
        <dl className="grid grid-cols-3 divide-x divide-slate-100">
          {[
            { label: "Requested", value: rm(claim.totalRequested), muted: false },
            { label: "Claimable", value: rm(claim.totalClaimable), muted: false, hint: "under the policy" },
            { label: "Approved", value: claim.totalApproved === null ? "–" : rm(claim.totalApproved), muted: claim.totalApproved === null },
          ].map((s) => (
            <div key={s.label} className="min-w-0 px-3 py-3 sm:px-5">
              <dt className="text-xs font-medium text-slate-500">
                {s.label}
                {s.hint ? <span className="hidden font-normal text-slate-400 sm:inline"> {s.hint}</span> : null}
              </dt>
              <dd className={cx("num mt-0.5 truncate text-[15px] font-semibold sm:text-lg", s.muted ? "text-slate-400" : "text-slate-900")}>{s.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {needsCard}
      {editable && !lines.length ? (
        <>
          {uploadCard}
          {addCard}
        </>
      ) : null}

      {lines.length ? (
        <Card
          title="Expenses"
          description={`${lines.length} line${lines.length === 1 ? "" : "s"}${issuesCount ? ` · ${issuesCount} check${issuesCount === 1 ? "" : "s"} ${editable ? "to look at" : "flagged"}` : ""}`}
          flush
          actions={
            editable ? (
              <form action={recheckClaim}>
                <input type="hidden" name="claimId" value={id} />
                <WorkingButton
                  working={aiReady ? "Checking every line with AI…" : "Running the checks…"}
                  size="sm"
                  variant="secondary"
                  title={aiReady ? "Runs the rule checks and asks AI whether each line fits the policy and the job." : "Runs the rule checks again."}
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  Re-check{aiReady ? " with AI" : ""}
                </WorkingButton>
              </form>
            ) : null
          }
          footer={
            <div className="flex w-full items-baseline justify-between gap-3 text-sm">
              <span className="text-slate-500">Total claimable</span>
              <span className="num font-semibold text-slate-900">{rm(claim.totalClaimable)}</span>
            </div>
          }
        >
          <ul className="divide-y divide-slate-100">
            {lines.map((l) => {
              const cat = catMap.get(l.categoryId);
              const sub = l.subtypeId ? subMap.get(l.subtypeId) : null;
              const lineAtts = atts.filter((a) => a.claimLineId === l.id);
              const lineChecks = chk.filter((c) => c.claimLineId === l.id);
              const issues = lineChecks.filter((c) => c.result !== "green").sort((a, b) => RANK[a.result] - RANK[b.result]);
              const passed = lineChecks.filter((c) => c.result === "green");
              const isAmount = !cat || cat.unit === "amount";
              const needsReceipt = isAmount && !!cat?.needsReceipt && lineAtts.length === 0;
              const reqText =
                cat && cat.unit !== "amount"
                  ? `${num(l.quantity, 1)} ${cat.unit} × ${rm(l.unitRate)}`
                  : l.currency !== "MYR"
                    ? `${l.currency} ${num(l.amountRequested)} × ${l.fxRate}`
                    : l.amountMyr !== l.amountClaimable
                      ? `${rm(l.amountMyr)} requested`
                      : null;
              const lineDecision = decided && l.lineStatus !== "pending" ? l.lineStatus : null;
              const dateParts = fmtDate(l.expenseDate).split(" ");
              const uploadForm = (
                <form action={addReceipts} encType="multipart/form-data" className="max-w-md rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                  <input type="hidden" name="claimId" value={id} />
                  <input type="hidden" name="lineId" value={l.id} />
                  <FileDrop name="receipts" compact label="Choose or drop receipts" />
                  <WorkingButton working={aiReady ? "Uploading and reading the receipt…" : "Uploading the receipt…"} size="sm" className="mt-2">
                    Add receipt
                  </WorkingButton>
                </form>
              );
              return (
                <li key={l.id} id={`expense-${l.id}`} className="grid scroll-mt-20 grid-cols-[minmax(0,1fr)_auto] gap-x-4 px-4 py-4 sm:grid-cols-[4.5rem_minmax(0,1fr)_10rem] sm:px-5">
                  <div className="hidden sm:block">
                    <div className="text-sm font-semibold text-slate-900">{dateParts[0]} {dateParts[1]}</div>
                    <div className="text-xs text-slate-500">{dateParts[2]}</div>
                  </div>

                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900">
                      {cat?.name}
                      {sub ? <span className="font-normal text-slate-500"> · {sub.name}</span> : null}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 sm:hidden">{fmtDate(l.expenseDate)}</div>
                    {l.description ? <div className="mt-0.5 text-sm text-slate-600">{l.description}</div> : null}
                    {isAmount && l.calcNote && l.amountClaimable !== l.amountMyr ? <div className="mt-0.5 text-xs text-slate-500">{l.calcNote}</div> : null}
                    {l.approverRemark ? (
                      <div className="mt-1.5 text-xs text-slate-700">
                        <span className="font-medium">Approver:</span> {l.approverRemark}
                      </div>
                    ) : null}
                  </div>

                  <div className="text-right sm:row-span-3">
                    <div className={cx("num text-sm font-semibold", lineDecision === "rejected" ? "text-slate-400 line-through" : "text-slate-900")}>{rm(l.amountClaimable)}</div>
                    {reqText ? <div className="num mt-0.5 text-xs text-slate-500">{reqText}</div> : null}
                    {lineDecision ? (
                      <div className="mt-1">
                        <Badge color={lineDecision === "approved" ? "green" : "red"} dot>
                          {lineDecision === "approved" ? `Approved ${rm(l.amountApproved ?? 0)}` : "Rejected"}
                        </Badge>
                      </div>
                    ) : null}
                  </div>

                  {/* chips: receipts, charge, checks, actions */}
                  <div className="col-span-2 mt-2.5 flex flex-wrap items-center gap-1.5 sm:col-span-1 sm:col-start-2">
                    {lineAtts.map((a) => <ReceiptChip key={a.id} a={a} editable={editable} canRead={!!provider} />)}
                    {needsReceipt ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-600/25">
                        <TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" /> Receipt needed
                      </span>
                    ) : null}
                    {claim.jobCodeId ? (
                      <span className={cx("rounded-md px-2 py-1 text-xs", l.chargeable ? "bg-sky-50 text-sky-800" : "bg-slate-100 text-slate-600")}>
                        {l.chargeable ? "Charged to client" : "Not charged to client"}
                      </span>
                    ) : null}
                    {passed.length ? (
                      <Reveal
                        tone="muted"
                        summary={
                          <>
                            <CircleCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                            {passed.length} check{passed.length === 1 ? "" : "s"} passed
                          </>
                        }
                      >
                        <CheckList items={passed} />
                      </Reveal>
                    ) : null}
                    {editable && isAmount ? (
                      <Reveal summary={<><Upload className="h-3.5 w-3.5" aria-hidden="true" />{lineAtts.length ? "Add another receipt" : "Upload receipt"}</>}>{uploadForm}</Reveal>
                    ) : null}
                    {editable && editing?.id !== l.id ? (
                      <LinkButton href={`/claims/${id}?editLine=${l.id}#expense-${l.id}`} icon={Pencil} size="sm" variant="secondary">Edit expense</LinkButton>
                    ) : null}
                    {editable ? (
                      <Reveal tone="danger" className="sm:ml-auto" summary={<><Trash2 className="h-3.5 w-3.5" aria-hidden="true" />Delete</>}>
                        <form action={deleteLine} className="flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50/60 px-3 py-2.5">
                          <input type="hidden" name="claimId" value={id} />
                          <input type="hidden" name="lineId" value={l.id} />
                          <span className="text-sm text-red-900">Delete this line? Any receipts on it go back to your upload inbox.</span>
                          <Button type="submit" variant="danger" size="sm">Delete line</Button>
                        </form>
                      </Reveal>
                    ) : null}
                  </div>

                  {issues.length ? (
                    <div className="col-span-2 mt-2.5 sm:col-span-1 sm:col-start-2">
                      <CheckList items={issues} />
                    </div>
                  ) : null}
                  {editing?.id === l.id ? (
                    <div className="col-span-full mt-3 overflow-hidden rounded-lg border border-slate-200 p-5">
                      <h3 className="mb-4 text-sm font-semibold text-slate-900">Edit expense</h3>
                      {errors.length ? <Notice tone="error">{errors.join(" ")}</Notice> : null}
                      <LineForm
                        key={`${l.id}-${claim.updatedAt.toISOString()}`}
                        editing={{ ...l, receiptCount: lineAtts.length, claimUpdatedAt: claim.updatedAt.toISOString() }}
                        claimId={id}
                        categories={categoriesFor(l)}
                        sites={siteOptions}
                        isJobClaim={!!claim.jobCodeId}
                        chargeableDefault={billable}
                        canBeChargeable={billable}
                        today={today()}
                        action={updateLine}
                      />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Card>
      ) : !editable ? (
        <Card title="Expenses">
          <p className="text-sm text-slate-500">This claim has no expense lines.</p>
        </Card>
      ) : null}

      {editable && lines.length ? (
        <>
          {uploadCard}
          {addCard}
        </>
      ) : null}

      {editable && lines.length ? (
        <section className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-brand-200 bg-brand-50/50 px-5 py-4">
          <div className="min-w-0 max-w-2xl">
            <div className="text-sm font-semibold text-slate-900">{resubmit ? "Ready to resubmit?" : "Ready to submit?"}</div>
            <p className="mt-0.5 text-sm text-slate-600">
              It goes to {claim.jobCodeId ? "the approvers of the job code" : "your line manager"}. Every line needs a valid date and, where required, a receipt.
            </p>
          </div>
          {submitForm()}
        </section>
      ) : null}

      <div className="space-y-3">
        <Disclosure summary={<span>History <span className="font-normal text-slate-500">· {history.length ? `${history.length} event${history.length === 1 ? "" : "s"}` : "nothing yet"}</span></span>}>
          {history.length ? (
            <ol className="relative space-y-3 border-l border-slate-200 pl-4">
              {history.map(({ a, name }) => (
                <li key={a.id} className="relative text-sm">
                  <span
                    aria-hidden="true"
                    className={cx(
                      "absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full ring-2 ring-white",
                      a.action === "reject" ? "bg-red-500" : a.action === "return" ? "bg-amber-500" : a.action === "approve" || a.action === "processed" ? "bg-emerald-500" : "bg-brand-500",
                    )}
                  />
                  <div>
                    <span className="font-medium text-slate-900">{ACTION_LABEL[a.action] ?? a.action}</span>
                    <span className="text-slate-500"> · {name} · {fmtTimestamp(a.createdAt)}</span>
                  </div>
                  {a.comment ? <div className="mt-0.5 text-slate-600">“{a.comment}”</div> : null}
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-slate-500">Nothing has happened to this claim yet. It is recorded here once it is submitted.</p>
          )}
        </Disclosure>
        {editable ? (
          <Disclosure summary="Rename this claim">
            <form action={updateTitle} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="claimId" value={id} />
              <label className="block min-w-0 flex-1 basis-64 text-sm">
                <span className="mb-1.5 block font-medium text-slate-700">Claim title</span>
                <Input name="title" maxLength={200} defaultValue={claim.title ?? ""} placeholder="e.g. ABC fieldwork, week of 30 Nov" />
              </label>
              <Button type="submit" variant="secondary">Save title</Button>
            </form>
          </Disclosure>
        ) : null}
      </div>
    </div>
  );
}
