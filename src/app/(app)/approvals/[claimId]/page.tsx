import { notFound, redirect } from "next/navigation";
import { eq, inArray } from "drizzle-orm";
import { ArrowDown, CornerDownLeft, ShieldCheck } from "lucide-react";
import { getDb } from "@/db";
import { approvals, attachments, checks, claimLines, claims, expenseCategories, users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { canApprove, canGiveFinalApproval, canViewClaim, finalSignoffIds, needsLeadSignoff } from "@/lib/approvers";
import { fmtDate, today } from "@/lib/dates";
import { fmtTimestamp } from "@/lib/timestamps";
import { rm, num } from "@/lib/money";
import { logView } from "@/lib/views";
import { jobDisplay, parseId } from "@/lib/finance/common";
import { daysLabel, daysSince, initials, plural } from "@/lib/finance/display";
import { Badge, Button, Card, LinkButton, ClaimStatusBadge, Disclosure, Field, Notice, PageHeader, Textarea, cx } from "@/components/ui";
import { decideClaim } from "../actions";
import { LineDecision } from "../_components/LineDecision";
import { DecisionSummary } from "../_components/DecisionSummary";
import { CheckList, Receipts } from "../_components/LineBits";

const ACTION_LABEL: Record<string, string> = {
  submit: "Submitted",
  resubmit: "Resubmitted",
  approve: "Approved",
  recommend: "Recommended for final approval",
  return: "Returned for correction",
  reject: "Rejected",
  adjust: "Line amount adjusted",
  processed: "Marked as paid",
  unprocess: "Payment status undone",
};
const ACTION_DOT: Record<string, string> = {
  approve: "bg-emerald-500",
  recommend: "bg-emerald-400",
  processed: "bg-violet-500",
  return: "bg-amber-500",
  reject: "bg-red-500",
  adjust: "bg-amber-400",
};
const LINE_LABEL: Record<string, { label: string; color: "green" | "red" | "gray" }> = {
  pending: { label: "Waiting", color: "gray" },
  approved: { label: "Approved", color: "green" },
  rejected: { label: "Rejected", color: "red" },
};
const FORM_ID = "decide-form";

export default async function ReviewPage({ params, searchParams }: { params: Promise<{ claimId: string }>; searchParams: Promise<{ error?: string }> }) {
  const user = await requireUser();
  const id = parseId((await params).claimId) ?? 0;
  const sp = await searchParams;
  const db = await getDb();
  const [claim] = id > 0 ? await db.select().from(claims).where(eq(claims.id, id)) : [];
  if (!claim) notFound();
  const mayAct = await canApprove(db, user, claim);
  if (!mayAct && !(await canViewClaim(db, user, claim))) redirect("/forbidden");

  await logView(db, user.id, "approval", claim.id);
  const [claimant] = await db.select().from(users).where(eq(users.id, claim.claimantId));
  const job = await jobDisplay(db, user, claim.jobCodeId);
  const lines = await db.select().from(claimLines).where(eq(claimLines.claimId, id)).orderBy(claimLines.expenseDate, claimLines.id);
  const cats = new Map((await db.select().from(expenseCategories)).map((c) => [c.id, c]));
  const allChecks = await db.select().from(checks).where(eq(checks.claimId, id));
  const files = await db.select().from(attachments).where(eq(attachments.claimId, id));
  const lineIds = lines.map((l) => l.id);
  const lineFiles = lineIds.length ? await db.select().from(attachments).where(inArray(attachments.claimLineId, lineIds)) : [];
  const allFiles = [...new Map([...files, ...lineFiles].map((f) => [f.id, f])).values()];
  const history = await db.select().from(approvals).where(eq(approvals.claimId, id)).orderBy(approvals.createdAt, approvals.id);
  const names = new Map((await db.select().from(users)).map((u) => [u.id, u.name]));

  const preparedBy = claim.preparedById ? names.get(claim.preparedById) ?? "a delegate" : null;
  const open = claim.status === "with_approver";
  const canAct = mayAct && open;
  const lead = await needsLeadSignoff(db, claim);
  const finalIds = lead ? await finalSignoffIds(db, claim) : [];
  const iCanFinalise = canAct && lead && (await canGiveFinalApproval(db, user, claim));
  const alreadyRecommended = history.some((h) => h.actorId === user.id && h.action === "recommend" && (!claim.submittedAt || h.createdAt >= claim.submittedAt));
  const recommending = canAct && lead && !iCanFinalise;
  const recommenders = [...new Set(history.filter((h) => h.action === "recommend" && (!claim.submittedAt || h.createdAt >= claim.submittedAt)).map((h) => names.get(h.actorId) ?? "someone"))];
  const finalNames = finalIds.map((i) => names.get(i) ?? "someone");
  const blocked = recommending && alreadyRecommended;
  const claimChecks = allChecks.filter((c) => !c.claimLineId);
  const otherDocs = allFiles.filter((f) => !f.claimLineId);

  const lineInfo = lines.map((l) => {
    const lc = allChecks.filter((c) => c.claimLineId === l.id);
    const red = lc.some((c) => c.result === "red");
    const amber = !red && lc.some((c) => c.result === "amber");
    const prefillReject = l.lineStatus === "pending" && l.amountApproved === 0 && !!l.approverRemark;
    const prefill = l.amountApproved ?? l.amountClaimable;
    return { l, lc, red, amber, prefillReject, defaultAmount: prefillReject ? l.amountClaimable : prefill };
  });
  const redLines = lineInfo.filter((x) => x.red).length;
  const amberLines = lineInfo.filter((x) => x.amber).length;
  const chargeableLines = lines.filter((l) => l.chargeable).length;
  const waited = daysSince(claim.submittedAt, today());
  const initialApproved = lineInfo.reduce((a, x) => a + (x.prefillReject ? 0 : Math.round(x.defaultAmount * 100)), 0) / 100;

  const decisionPanel = canAct ? (
    <Card title={recommending ? "Your recommendation" : "Your decision"} className="xl:mb-0">
      <DecisionSummary
        formId={FORM_ID}
        claimable={claim.totalClaimable}
        lines={lineInfo.map((x) => ({ id: x.l.id, claimable: x.l.amountClaimable, red: x.red }))}
        initial={{
          approved: initialApproved,
          rejectedLines: lineInfo.filter((x) => x.prefillReject).length,
          reducedLines: lineInfo.filter((x) => !x.prefillReject && x.defaultAmount < x.l.amountClaimable).length,
          redApproved: lineInfo.filter((x) => x.red && !x.prefillReject).length,
        }}
      />
      <div className="mt-4">
        <Field
          label="Comment"
          hint={redLines ? "Required to return or reject, and to approve a line with a problem flag." : "Required to return or reject the claim."}
        >
          <Textarea name="comment" rows={3} placeholder={redLines ? "Why the flagged line is acceptable, or what to fix" : "Visible to the claimant"} />
        </Field>
      </div>
      <div className="mt-4 space-y-2">
        {blocked ? (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">You have already recommended this claim. It is waiting for final approval.</p>
        ) : (
          <Button size="lg" name="intent" value="approve" icon={ShieldCheck} className="w-full">
            {recommending ? "Recommend approval" : "Approve claim"}
          </Button>
        )}
        <div className="flex gap-2">
          <Button name="intent" value="return" variant="secondary" icon={CornerDownLeft} className="flex-1">
            Return for correction
          </Button>
          <Button name="intent" value="reject" variant="danger-outline">
            Reject
          </Button>
        </div>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-slate-500">
        Approve uses the amounts and decisions on each line. Return sends the claim back to {claimant?.name.split(" ")[0] ?? "the claimant"} to edit and resubmit.
      </p>
    </Card>
  ) : (
    <Card title="Decision" className="xl:mb-0">
      <dl className="space-y-1.5 text-sm">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-slate-500">Status</dt>
          <dd>
            <ClaimStatusBadge status={claim.status} />
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-slate-500">Claimable</dt>
          <dd className="num">{rm(claim.totalClaimable)}</dd>
        </div>
        {claim.totalApproved !== null ? (
          <div className="flex items-baseline justify-between gap-3 border-t border-slate-100 pt-2">
            <dt className="font-medium text-slate-900">Approved</dt>
            <dd className="num text-xl font-semibold">{rm(claim.totalApproved)}</dd>
          </div>
        ) : null}
        {claim.decidedById ? (
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-slate-500">Decided by</dt>
            <dd className="text-right">
              {names.get(claim.decidedById)}
              <span className="block text-xs text-slate-500">{fmtTimestamp(claim.decidedAt)}</span>
            </dd>
          </div>
        ) : null}
      </dl>
      <p className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
        {mayAct ? (open ? "" : "This claim has already been decided.") : "You can view this claim, but only its approvers can decide it."}
      </p>
    </Card>
  );

  return (
    <div className={canAct ? "pb-4" : undefined}>
      <PageHeader
        title={claim.claimNo}
        subtitle={claim.title ?? undefined}
        back={{ href: "/approvals", label: "Back to waiting for me" }}
        actions={
          canAct ? (
            <LinkButton size="sm" variant="secondary" href="#decision" icon={ArrowDown} className="xl:hidden">
              Go to decision
            </LinkButton>
          ) : undefined
        }
        meta={
          <>
            <ClaimStatusBadge status={claim.status} />
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span>First submitted {fmtTimestamp(claim.submittedAt)}</span>
            {open && claim.submittedAt ? (
              <>
                <span className="text-slate-300" aria-hidden="true">·</span>
                <span className={waited > 5 ? "font-medium text-amber-700" : undefined}>Waiting {daysLabel(waited).toLowerCase()}</span>
              </>
            ) : null}
          </>
        }
      />
      {sp.error ? <Notice tone="error" title="Your decision was not saved">{sp.error}</Notice> : null}
      {lead ? (
        <Notice tone="info" title="Final approval by the engagement lead">
          This claim is above the sign-off limit. The final approval must come from {finalNames.length ? finalNames.join(" or ") : "an engagement lead (none is available; ask an administrator)"}.
          {recommenders.length ? ` Recommended by ${recommenders.join(", ")}.` : ""}
          {recommending && !alreadyRecommended ? " Your approval is recorded as a recommendation and they are asked for the final approval." : ""}
        </Notice>
      ) : null}

      <form id={FORM_ID} action={decideClaim}>
        <input type="hidden" name="claimId" value={claim.id} />
        <div className="grid gap-x-6 xl:grid-cols-[minmax(0,1fr)_21rem]">
          {/* Left: summary and lines */}
          <div className="min-w-0">
            <Card>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-50 text-sm font-semibold text-brand-700 ring-1 ring-brand-100" aria-hidden="true">
                    {initials(claimant?.name)}
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900">{claimant?.name ?? "Unknown"}</div>
                    <div className="text-sm text-slate-500">
                      {preparedBy ? (
                        <>
                          Prepared by {preparedBy} for {claimant?.name.split(" ")[0] ?? "the claimant"}
                        </>
                      ) : (
                        claimant?.title ?? "Staff"
                      )}
                    </div>
                  </div>
                </div>
                <div className="sm:text-right">
                  <div className="text-xs font-medium text-slate-500">Claimable</div>
                  <div className="num text-2xl font-semibold tracking-tight text-slate-900">{rm(claim.totalClaimable)}</div>
                  {claim.totalRequested !== claim.totalClaimable ? <div className="num text-xs text-slate-500">Requested {rm(claim.totalRequested)}</div> : null}
                </div>
              </div>
              <div className="mt-5 border-t border-slate-100 pt-4">
                <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
                  <div className="col-span-2 min-w-0 sm:col-span-1">
                    <dt className="text-xs font-medium text-slate-500">Job code</dt>
                    <dd className="mt-0.5 text-sm font-medium text-slate-900">{job ? job.code : "Staff benefit"}</dd>
                    <dd className="mt-0.5 text-xs text-slate-500">{job ? (job.confidentialHidden ? job.name : `${job.client} · ${job.name}`) : "Approved by the line manager"}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs font-medium text-slate-500">Lines</dt>
                    <dd className="mt-0.5 text-sm text-slate-900">{plural(lines.length, "line")}</dd>
                    {job ? <dd className="mt-0.5 text-xs text-slate-500">{chargeableLines} charged to the client</dd> : null}
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs font-medium text-slate-500">Flags</dt>
                    <dd className="mt-1 flex flex-wrap gap-1.5">
                      {redLines ? <Badge color="red" dot>{plural(redLines, "problem")}</Badge> : null}
                      {amberLines ? <Badge color="amber" dot>{amberLines} to check</Badge> : null}
                      {!redLines && !amberLines ? <Badge color="green" dot>No problems</Badge> : null}
                    </dd>
                  </div>
                </dl>
              </div>
              {claimChecks.length ? (
                <div className="mt-4 rounded-lg bg-slate-50 px-3 py-2.5">
                  <div className="mb-1.5 text-xs font-medium text-slate-500">Checks on the whole claim</div>
                  <CheckList checks={claimChecks} />
                </div>
              ) : null}
              {otherDocs.length ? (
                <div className="mt-4">
                  <div className="mb-1.5 text-xs font-medium text-slate-500">Other documents</div>
                  <Receipts files={otherDocs} />
                </div>
              ) : null}
            </Card>

            <Card
              flush
              title={`Lines (${lines.length})`}
              description={
                canAct
                  ? redLines
                    ? `${plural(redLines, "line has", "lines have")} a problem. Lines are approved at the claimable amount unless you change them.`
                    : "Every line is approved at its claimable amount unless you reduce or reject it."
                  : undefined
              }
            >
              <ul className="divide-y divide-slate-100">
                {lineInfo.map(({ l, lc, red, amber, prefillReject, defaultAmount }) => {
                  const cat = cats.get(l.categoryId);
                  const recs = allFiles.filter((f) => f.claimLineId === l.id);
                  const st = LINE_LABEL[l.lineStatus] ?? { label: l.lineStatus, color: "gray" as const };
                  const [y, m, d] = l.expenseDate.split("-");
                  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m) - 1];
                  return (
                    <li key={l.id} className={cx("relative px-4 py-4 sm:px-5", red && "bg-red-50/50", amber && "bg-amber-50/30")}>
                      {red || amber ? <span className={cx("absolute inset-y-0 left-0 w-1", red ? "bg-red-500" : "bg-amber-400")} aria-hidden="true" /> : null}
                      <div className="flex gap-4">
                        <div className="hidden w-12 shrink-0 flex-col items-center self-start rounded-lg border border-slate-200 bg-white py-1.5 text-center sm:flex" aria-hidden="true">
                          <span className="text-[11px] font-medium uppercase leading-none text-slate-500">{month}</span>
                          <span className="num mt-1 text-lg font-semibold leading-none text-slate-900">{Number(d)}</span>
                          <span className="num mt-1 text-[10px] leading-none text-slate-400">{y}</span>
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-4">
                            <div className="min-w-0">
                              <div className="text-xs text-slate-500 sm:hidden">{fmtDate(l.expenseDate)}</div>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                <span className="font-medium text-slate-900">{cat?.name ?? "Expense"}</span>
                                <span className="sr-only">, {fmtDate(l.expenseDate)}</span>
                                {job ? l.chargeable ? <Badge color="blue">Charged to client</Badge> : <Badge>Not charged to client</Badge> : null}
                              </div>
                              {l.description ? <p className="mt-0.5 text-sm text-slate-600">{l.description}</p> : null}
                              {l.quantity !== null || l.calcNote ? (
                                <p className="mt-0.5 text-xs text-slate-500">
                                  {l.quantity !== null ? `${num(l.quantity, 1)} ${cat?.unit === "km" ? "km" : l.quantity === 1 ? "day" : "days"} × ${rm(l.unitRate)}` : null}
                                  {l.quantity !== null && l.calcNote && !/^\d+(\.\d+)?\s*(km|day)/i.test(l.calcNote) ? <> · {l.calcNote}</> : l.quantity === null ? l.calcNote : null}
                                </p>
                              ) : null}
                            </div>
                            <div className="shrink-0 text-right">
                              <div className="num font-semibold text-slate-900">{rm(l.amountClaimable)}</div>
                              {l.currency !== "MYR" ? (
                                <div className="num text-xs text-slate-500">
                                  {l.currency} {num(l.amountRequested, 2)} @ {num(l.fxRate, 4)}
                                </div>
                              ) : l.amountRequested !== l.amountClaimable ? (
                                <div className="num text-xs text-slate-500">
                                  Asked <span className="line-through">{rm(l.amountRequested)}</span>
                                </div>
                              ) : null}
                            </div>
                          </div>

                          {lc.length ? <CheckList checks={lc} className="mt-2.5" /> : null}
                          <div className="mt-2.5">
                            <Receipts files={recs} />
                          </div>

                          <div className={cx("mt-3 rounded-lg border p-3", red ? "border-red-100 bg-white" : "border-slate-200 bg-slate-50/70")}>
                            {canAct ? (
                              <LineDecision
                                id={l.id}
                                claimable={l.amountClaimable}
                                defaultReject={prefillReject}
                                defaultAmount={defaultAmount}
                                defaultRemark={l.approverRemark ?? ""}
                                flagged={red || amber}
                              />
                            ) : (
                              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                                <div className="flex min-w-0 items-center gap-2">
                                  <Badge color={st.color} dot>
                                    {st.label}
                                  </Badge>
                                  {l.approverRemark ? <span className="text-slate-600">{l.approverRemark}</span> : null}
                                </div>
                                {l.amountApproved !== null ? <span className="num font-medium">{rm(l.amountApproved)}</span> : null}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          </div>

          {/* Right on wide screens, after the lines on smaller ones: the decision. */}
          <aside id="decision" className="scroll-mt-20 xl:col-start-2 xl:row-span-2 xl:row-start-1" aria-label="Decision">
            <div className="xl:sticky xl:top-24">{decisionPanel}</div>
          </aside>

          <div className="min-w-0 xl:col-start-1">
            <Disclosure className="mb-6 shadow-card" summary={<span>History <span className="font-normal text-slate-500">· {plural(history.length, "event")}</span></span>}>
              {history.length ? (
                <ol className="relative space-y-4 py-1">
                  {history.map((h, i) => (
                    <li key={h.id} className="relative flex gap-3">
                      {i < history.length - 1 ? <span className="absolute left-[5px] top-4 h-[calc(100%+0.25rem)] w-px bg-slate-200" aria-hidden="true" /> : null}
                      <span className={cx("mt-1.5 h-[11px] w-[11px] shrink-0 rounded-full ring-4 ring-white", ACTION_DOT[h.action] ?? "bg-slate-300")} aria-hidden="true" />
                      <div className="min-w-0 text-sm">
                        <div>
                          <span className="font-medium text-slate-900">{ACTION_LABEL[h.action] ?? h.action.charAt(0).toUpperCase() + h.action.slice(1)}</span>
                          <span className="text-slate-500">
                            {" "}
                            by {names.get(h.actorId) ?? "someone"} · {fmtTimestamp(h.createdAt)}
                          </span>
                        </div>
                        {h.comment ? <p className="mt-0.5 text-slate-600">“{h.comment}”</p> : null}
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-slate-500">No activity yet.</p>
              )}
            </Disclosure>
          </div>
        </div>
      </form>
    </div>
  );
}
