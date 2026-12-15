import { and, eq, inArray, isNull, sql, desc } from "drizzle-orm";
import { BadgeCheck, ClipboardCheck, FilePen, Inbox, MapPin, Plus, RotateCcw, Upload, Wallet, Hourglass, type LucideIcon } from "lucide-react";
import { getDb } from "@/db";
import { approvals, attachments, claimLines, claims, jobCodes, users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { myJobCodes, jobPhase, closeDate } from "@/lib/jobcodes";
import { approverIdsForClaim } from "@/lib/approvers";
import { fmtDate, today } from "@/lib/dates";
import { rm } from "@/lib/money";
import { PageHeader, Card, Stat, StatGrid, LinkButton, cx } from "@/components/ui";
import { ClaimProgressList } from "./claims/_components/ClaimProgressList";
import { CloseIn } from "./claims/_components/List";

type Attention = { key: string; icon: LucideIcon; tone: "amber" | "blue" | "slate"; title: string; detail?: string; action: { href: string; label: string } };

const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const CLAIMS_PER_PAGE = 6;

export default async function Home({ searchParams }: { searchParams: Promise<{ claimsPage?: string }> }) {
  const user = await requireUser();
  const db = await getDb();
  const t = today();
  const [{ total, draft, returned, pending, awaitingPayment, awaitingPaymentCount, paid, paidCount }] = await db
    .select({
      total: sql<number>`count(*)::int`,
      draft: sql<number>`count(*) filter (where status = 'draft')::int`,
      returned: sql<number>`count(*) filter (where status = 'returned')::int`,
      pending: sql<number>`count(*) filter (where status in ('submitted','with_approver'))::int`,
      awaitingPayment: sql<number>`coalesce(sum(total_approved) filter (where status = 'approved'), 0)::float`,
      awaitingPaymentCount: sql<number>`count(*) filter (where status = 'approved')::int`,
      paid: sql<number>`coalesce(sum(total_approved) filter (where status = 'processed'), 0)::float`,
      paidCount: sql<number>`count(*) filter (where status = 'processed')::int`,
    })
    .from(claims)
    .where(eq(claims.claimantId, user.id));

  const requestedPage = Number((await searchParams).claimsPage);
  const pageCount = Math.max(1, Math.ceil(total / CLAIMS_PER_PAGE));
  const claimPage = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, pageCount) : 1;
  const mine = await db.select({
    id: claims.id,
    claimNo: claims.claimNo,
    title: claims.title,
    jobCodeId: claims.jobCodeId,
    status: claims.status,
    totalClaimable: claims.totalClaimable,
    submittedAt: claims.submittedAt,
    decidedAt: claims.decidedAt,
    processedAt: claims.processedAt,
  }).from(claims)
    .where(eq(claims.claimantId, user.id))
    .orderBy(desc(claims.updatedAt), desc(claims.id))
    .limit(CLAIMS_PER_PAGE)
    .offset((claimPage - 1) * CLAIMS_PER_PAGE);

  const [expenseClaims, open] = await Promise.all([
    mine.length ? db.selectDistinct({ claimId: claimLines.claimId }).from(claimLines).where(inArray(claimLines.claimId, mine.map((claim) => claim.id))) : [],
    db.select().from(claims).where(inArray(claims.status, ["submitted", "with_approver"])),
  ]);
  let waiting = 0;
  for (const c of open) if ((await approverIdsForClaim(db, c)).includes(user.id) && c.claimantId !== user.id) waiting++;

  const jobs = (await myJobCodes(db, user.id))
    .filter((j) => ["active", "buffer"].includes(jobPhase(j)))
    .sort((a, b) => closeDate(a).localeCompare(closeDate(b)));
  const jobMap = new Map((await db.select({ id: jobCodes.id, code: jobCodes.code }).from(jobCodes)).map((j) => [j.id, j.code]));

  // What needs this person's attention, most urgent first.
  const [{ inbox }] = await db
    .select({ inbox: sql<number>`count(*)::int` })
    .from(attachments)
    .where(and(eq(attachments.uploaderId, user.id), eq(attachments.status, "unsorted"), isNull(attachments.claimId)));
  const returnedClaims = await db.select().from(claims).where(and(eq(claims.claimantId, user.id), eq(claims.status, "returned"))).orderBy(desc(claims.updatedAt));
  const draftClaims = await db.select().from(claims).where(and(eq(claims.claimantId, user.id), eq(claims.status, "draft"))).orderBy(desc(claims.updatedAt)).limit(3);
  const returnNotes = returnedClaims.length
    ? await db
        .select({ claimId: approvals.claimId, comment: approvals.comment, name: users.name, at: approvals.createdAt })
        .from(approvals)
        .innerJoin(users, eq(users.id, approvals.actorId))
        .where(and(inArray(approvals.claimId, returnedClaims.map((c) => c.id)), eq(approvals.action, "return")))
        .orderBy(desc(approvals.createdAt))
    : [];

  const attention: Attention[] = [];
  if (waiting)
    attention.push({
      key: "approve",
      icon: ClipboardCheck,
      tone: "blue",
      title: `${waiting} claim${waiting === 1 ? " is" : "s are"} waiting for your approval`,
      detail: "Claims from your team or job codes.",
      action: { href: "/approvals", label: "Review" },
    });
  for (const c of returnedClaims) {
    const note = returnNotes.find((n) => n.claimId === c.id);
    attention.push({
      key: `r${c.id}`,
      icon: RotateCcw,
      tone: "amber",
      title: `${c.claimNo}${c.title ? ` · ${c.title}` : ""} was returned to you`,
      detail: note ? `${note.name}: “${note.comment || "No comment given."}”` : "Make the changes asked for and resubmit.",
      action: { href: `/claims/${c.id}`, label: "Fix and resubmit" },
    });
  }
  if (inbox)
    attention.push({
      key: "inbox",
      icon: Inbox,
      tone: "amber",
      title: `${inbox} document${inbox === 1 ? " is" : "s are"} waiting in your upload inbox`,
      detail: "Add them to a claim so they are not forgotten.",
      action: { href: "/claims/inbox", label: "Open inbox" },
    });
  for (const c of draftClaims)
    attention.push({
      key: `d${c.id}`,
      icon: FilePen,
      tone: "slate",
      title: `${c.claimNo}${c.title ? ` · ${c.title}` : ""} is still a draft`,
      detail: `${c.jobCodeId ? jobMap.get(c.jobCodeId) ?? "Project" : "Staff benefit"} · ${c.totalRequested > 0 ? `${rm(c.totalRequested)} so far` : "no expenses yet"}`,
      action: { href: `/claims/${c.id}`, label: "Continue" },
    });

  const toneCls = { amber: "bg-amber-50 text-amber-700", blue: "bg-brand-50 text-brand-700", slate: "bg-slate-100 text-slate-600" };
  const draftHref = returned > 0 && draft === 0 ? "/claims?status=returned" : "/claims?status=draft";
  const claimsWithExpenses = new Set(expenseClaims.map(({ claimId }) => claimId));
  const progressRows = mine.map((claim) => ({
    ...claim,
    hasExpenses: claimsWithExpenses.has(claim.id),
    project: claim.jobCodeId ? jobMap.get(claim.jobCodeId) ?? "Project" : "Staff benefit",
  }));

  return (
    <>
      <PageHeader
        title={`Hello, ${user.name.split(" ")[0]}`}
        subtitle={`${WEEKDAY[new Date(t + "T00:00:00Z").getUTCDay()]}, ${fmtDate(t)}`}
        actions={
          <>
            <LinkButton href="/claims/new" icon={Plus} className="w-full sm:w-auto">New claim</LinkButton>
            <LinkButton href="/claims/inbox" variant="secondary" icon={Upload} className="flex-1 sm:flex-none">Upload receipts</LinkButton>
            <LinkButton href="/site-visits/new" variant="secondary" icon={MapPin} className="flex-1 sm:flex-none">Plan site visits</LinkButton>
          </>
        }
      />

      <StatGrid cols={4}>
        <Stat
          label="Drafts and returned"
          value={draft + returned}
          hint={draft + returned ? (returned ? `${returned} returned, ${draft} draft${draft === 1 ? "" : "s"}` : "Not submitted yet") : "Nothing unfinished"}
          href={draftHref}
          tone={draft + returned ? "attention" : "default"}
          icon={FilePen}
        />
        <Stat label="With approver" value={pending} hint={pending ? "Waiting for a decision" : "Nothing waiting"} href="/claims?status=with_approver" icon={Hourglass} />
        <Stat
          label="Awaiting payment"
          value={rm(awaitingPayment)}
          hint={awaitingPaymentCount ? `${awaitingPaymentCount} approved claim${awaitingPaymentCount === 1 ? "" : "s"}` : "No approved claims waiting"}
          href="/claims?status=approved"
          icon={Wallet}
        />
        <Stat
          label="Paid"
          value={rm(paid)}
          hint={paidCount ? `${paidCount} paid claim${paidCount === 1 ? "" : "s"}` : "No payments recorded"}
          href="/claims?status=processed"
          tone="good"
          icon={BadgeCheck}
        />
      </StatGrid>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(17rem,1fr)] xl:items-start">
        <ClaimProgressList rows={progressRows} page={claimPage} pageSize={CLAIMS_PER_PAGE} total={total} />
        <div className="grid min-w-0 gap-6">
          {attention.length ? (
            <Card title="Needs your attention" className="!mb-0" flush>
              <ul className="divide-y divide-slate-100">
                {attention.map((a) => (
                  <li key={a.key} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 px-4 py-3 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:px-5">
                    <span className={cx("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", toneCls[a.tone])}>
                      <a.icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 [overflow-wrap:anywhere]">
                      <div className="text-sm font-medium text-slate-900">{a.title}</div>
                      {a.detail ? <div className="mt-0.5 text-xs text-slate-500">{a.detail}</div> : null}
                    </div>
                    <LinkButton href={a.action.href} size="sm" variant="secondary" className="col-start-2 w-fit shrink-0 sm:col-start-3">
                      {a.action.label}
                    </LinkButton>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
          <Card title="My open job codes" description="Submit claims before the closing date." className="!mb-0 self-start" flush>
            {jobs.length === 0 ? (
              <p className="px-5 py-6 text-sm text-slate-500">You are not on any open job code. Ask your engagement lead to add you, or claim a staff benefit.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {jobs.map((j) => (
                  <li key={j.id} className="px-4 py-3 sm:px-5">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <span className="text-sm font-medium text-slate-900">{j.code}</span>
                      <CloseIn close={closeDate(j)} today={t} short />
                    </div>
                    <div className="mt-0.5 text-sm text-slate-600 [overflow-wrap:anywhere]">{j.name}</div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      Claims close <time dateTime={closeDate(j)}>{fmtDate(closeDate(j))}</time>
                      {jobPhase(j) === "buffer" ? " · project has ended" : ""}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
