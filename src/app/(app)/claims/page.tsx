import { and, desc, eq, ne, sql } from "drizzle-orm";
import { FileText, Plus, Upload } from "lucide-react";
import { getDb } from "@/db";
import { claims, jobCodes, users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { today, fmtDate } from "@/lib/dates";
import { fmtTimestamp } from "@/lib/timestamps";
import { rm } from "@/lib/money";
import { Card, CellText, ClaimStatusBadge, CLAIM_STATUS, FilterPills, LinkButton, Notice, PageHeader, Table, Td, EmptyState } from "@/components/ui";
import { benefitBalances } from "@/lib/claims/balances";
import { Meter, MobileItem } from "./_components/List";
import { BulkSubmit } from "./_components/BulkSubmit";

const FILTERS: Array<{ key: string; label: string }> = [
  { key: "", label: "All" },
  { key: "draft", label: "Drafts" },
  { key: "with_approver", label: "With approver" },
  { key: "returned", label: "Returned" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
  { key: "processed", label: "Paid" },
];

export default async function ClaimsPage({ searchParams }: { searchParams: Promise<{ status?: string; error?: string }> }) {
  const user = await requireUser();
  const db = await getDb();
  const { status, error } = await searchParams;
  // only statuses offered by the filter bar are valid ("submitted" is never a resting state: a submitted claim goes straight to "With approver")
  const valid = status && FILTERS.some((f) => f.key === status) && status in CLAIM_STATUS ? (status as keyof typeof CLAIM_STATUS) : null;

  const jobs = new Map((await db.select().from(jobCodes)).map((j) => [j.id, j]));
  const mine = await db
    .select()
    .from(claims)
    .where(and(eq(claims.claimantId, user.id), valid ? eq(claims.status, valid as "draft") : undefined))
    .orderBy(desc(claims.createdAt), desc(claims.id));
  const prepared = await db
    .select({ c: claims, claimant: users.name })
    .from(claims)
    .innerJoin(users, eq(users.id, claims.claimantId))
    .where(and(eq(claims.preparedById, user.id), ne(claims.claimantId, user.id), valid ? eq(claims.status, valid as "draft") : undefined))
    .orderBy(desc(claims.createdAt), desc(claims.id));
  const counts = new Map(
    (await db.select({ status: claims.status, n: sql<number>`count(*)::int` }).from(claims).where(eq(claims.claimantId, user.id)).groupBy(claims.status)).map((r) => [r.status as string, r.n]),
  );
  const total = [...counts.values()].reduce((a, n) => a + n, 0);
  const balances = await benefitBalances(db, user.id, today());

  const pills = FILTERS.map((f) => ({ key: f.key, label: f.label, href: f.key ? `/claims?status=${f.key}` : "/claims", count: f.key ? counts.get(f.key) ?? 0 : total })).filter(
    (f) => f.key === "" || f.key === "processed" || f.count > 0 || f.key === valid,
  );
  const jobLabel = (c: (typeof mine)[number]) => (c.jobCodeId ? jobs.get(c.jobCodeId)?.code ?? "Project" : "Staff benefit");
  const todo = (s: string) => s === "draft" || s === "returned";
  /** Can be ticked for "Submit selected": a draft or returned claim with at least one expense. */
  const ready = (c: (typeof mine)[number]) => todo(c.status) && Number(c.totalRequested) > 0;
  const deletable = (c: (typeof mine)[number]) => c.claimantId === user.id && c.status === "draft" && !c.submittedAt;
  const canPick = (c: (typeof mine)[number]) => ready(c) || deletable(c);
  const selectable = [...mine, ...prepared.map((p) => p.c)].filter(canPick).length;
  const pick = (c: (typeof mine)[number]) =>
    canPick(c) ? (
      <input
        type="checkbox"
        data-bulk-claim={c.id}
        data-can-delete={deletable(c) ? "yes" : undefined}
        data-can-submit={ready(c) ? "yes" : undefined}
        data-bulk-name={`${c.claimNo}${c.title ? ` · ${c.title}` : ""}`}
        aria-label={`Select ${c.claimNo}`}
        className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
      />
    ) : null;

  const table = (claimsToShow: Array<{ c: (typeof mine)[number]; who?: string }>) => {
    const canSelect = claimsToShow.some(({ c }) => canPick(c));
    const rows = claimsToShow.map(({ c, who }) => {
      const title = c.title?.trim() || c.claimNo;
      const description = [title !== c.claimNo ? c.claimNo : null, jobLabel(c), who ? `for ${who}` : null].filter(Boolean).join(" · ");
      const href = `/claims/${c.id}`;
      const verb = todo(c.status) ? "Continue" : "Open";
      const firstEvent = c.submittedAt ?? c.createdAt;
      const activity = (
        <div className="text-xs text-slate-500">
          {c.submittedAt ? "First submitted" : "Created"}{" "}
          <time className="whitespace-nowrap" dateTime={firstEvent.toISOString()}>{fmtTimestamp(firstEvent)}</time>
          {c.processedAt ? <div className="mt-0.5">Paid <time dateTime={c.processedAt}>{fmtDate(c.processedAt)}</time></div> : null}
        </div>
      );
      const amounts = (
        <>
          {c.totalRequested !== c.totalClaimable ? <span className="block">Requested {rm(c.totalRequested)}</span> : null}
          {c.totalApproved !== null ? <span className="block">Approved {rm(c.totalApproved)}</span> : null}
        </>
      );
      const action = (
        <LinkButton href={href} size="sm" variant="secondary" className="w-20 shrink-0 whitespace-nowrap" aria-label={`${verb} ${c.claimNo}`}>
          {verb}
        </LinkButton>
      );
      return { c, title, description, href, activity, amounts, action };
    });

    return (
      <>
        <div className="hidden md:block">
          <Table head={[
            ...(canSelect ? [{ label: <span className="sr-only">Select</span>, className: "w-px" }] : []),
            "Claim",
            "Status and activity",
            { label: "Claimable", align: "right" },
            { label: <span className="sr-only">Actions</span>, className: "w-28" },
          ]}>
            {rows.map(({ c, title, description, href, activity, amounts, action }) => (
              <tr key={c.id} className="hover:bg-slate-50/60">
                {canSelect ? <Td valign="middle" className="w-px pr-0">{pick(c)}</Td> : null}
                <Td valign="middle"><CellText href={href} primary={title} secondary={description} /></Td>
                <Td valign="middle">
                  <ClaimStatusBadge status={c.status} />
                  <div className="mt-1">{activity}</div>
                </Td>
                <Td num valign="middle">
                  <div className="font-semibold text-slate-900">{rm(c.totalClaimable)}</div>
                  <div className="text-xs leading-relaxed text-slate-500">{amounts}</div>
                </Td>
                <Td valign="middle" className="w-28 whitespace-nowrap text-right">{action}</Td>
              </tr>
            ))}
          </Table>
        </div>
        <ul className="divide-y divide-slate-100 md:hidden">
          {rows.map(({ c, title, description, href, activity, amounts, action }) => (
            <MobileItem
              key={c.id}
              href={href}
              primary={<span className="[overflow-wrap:anywhere]">{title}</span>}
              secondary={<><div className="[overflow-wrap:anywhere]">{description}</div><div className="mt-1">{activity}</div></>}
              right={rm(c.totalClaimable)}
              rightSub={<><span className="block">Claimable</span>{amounts}</>}
              meta={<ClaimStatusBadge status={c.status} />}
              action={action}
              leading={pick(c)}
            />
          ))}
        </ul>
      </>
    );
  };

  return (
    <div>
      <PageHeader
        title="My claims"
        actions={
          <>
            <LinkButton href="/claims/inbox" variant="secondary" icon={Upload}>Upload receipts</LinkButton>
            <LinkButton href="/claims/new" icon={Plus}>New claim</LinkButton>
          </>
        }
      />
      {error ? <Notice tone="error">{error}</Notice> : null}

      <Card flush>
        <div className="border-b border-slate-100 px-5 py-3">
          <FilterPills items={pills} active={valid ?? ""} />
        </div>
        <BulkSubmit selectable={selectable} />
        {mine.length === 0 ? (
          <div className="p-5">
            <EmptyState
              icon={FileText}
              title={valid ? "No claims with this status" : "You have no claims yet"}
              action={valid ? <LinkButton href="/claims" variant="secondary">Show all claims</LinkButton> : <LinkButton href="/claims/new" icon={Plus}>New claim</LinkButton>}
            >
              {valid ? "Choose another filter above to see your other claims." : "Start a claim, add your expenses and submit it for approval."}
            </EmptyState>
          </div>
        ) : (
          table(mine.map((c) => ({ c })))
        )}
      </Card>

      {prepared.length ? (
        <Card title="Claims I prepared for others" description="Claims you started on behalf of someone else." flush>
          {table(prepared.map((p) => ({ c: p.c, who: p.claimant })))}
        </Card>
      ) : null}

      {balances.length ? (
        <Card title="Staff benefit balances" description="What you can still claim this period. Pending claims count against the limit." flush>
          <ul className="grid divide-y divide-slate-100 md:grid-cols-2 md:divide-y-0">
            {balances.map((b, i) => (
              <li key={b.categoryId} className={`px-5 py-4 ${i >= 2 ? "md:border-t md:border-slate-100" : ""} ${i % 2 === 1 ? "md:border-l md:border-slate-100" : ""}`}>
                <div className="flex items-baseline justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-slate-900">{b.name}</div>
                    <div className="text-xs text-slate-500">{b.periodLabel}{b.clauseRef ? ` · clause ${b.clauseRef}` : ""}</div>
                  </div>
                  <div className={`num shrink-0 text-sm font-semibold ${b.remaining <= 0 ? "text-amber-700" : "text-slate-900"}`}>
                    {rm(b.remaining)} <span className="font-normal text-slate-500">left</span>
                  </div>
                </div>
                <div className="mt-2.5"><Meter approved={b.approved} pending={b.pending} limit={b.limit} /></div>
                <div className="num mt-1.5 flex flex-wrap justify-between gap-x-3 text-xs text-slate-500">
                  <span>{rm(b.approved)} approved{b.pending ? ` · ${rm(b.pending)} pending` : ""}</span>
                  <span>Limit {rm(b.limit)}</span>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
