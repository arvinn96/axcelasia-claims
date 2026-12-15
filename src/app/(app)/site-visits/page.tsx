import { desc, eq, inArray } from "drizzle-orm";
import { MapPin, Plus } from "lucide-react";
import { getDb } from "@/db";
import { claims, clientSites, expenseCategories, jobCodes, siteVisitDays, siteVisitPlans } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { fmtDate } from "@/lib/dates";
import { fmtTimestamp } from "@/lib/timestamps";
import { LinkButton, PageHeader, Card, Table, Td, EmptyState, CellText, ClaimStatusBadge } from "@/components/ui";
import { DesktopOnly, MobileItem, MobileList } from "../claims/_components/List";

export default async function SiteVisitsPage() {
  const user = await requireUser();
  const db = await getDb();
  const plans = await db.select().from(siteVisitPlans).where(eq(siteVisitPlans.claimantId, user.id)).orderBy(desc(siteVisitPlans.id));
  const ids = plans.map((p) => p.id);
  const days = ids.length ? await db.select().from(siteVisitDays).where(inArray(siteVisitDays.planId, ids)) : [];
  const jobs = new Map((await db.select().from(jobCodes)).map((j) => [j.id, j]));
  const cats = new Map((await db.select().from(expenseCategories)).map((c) => [c.id, c.name]));
  const sites = new Map((await db.select().from(clientSites)).map((s) => [s.id, s.label]));
  const cl = new Map((await db.select().from(claims).where(eq(claims.claimantId, user.id))).map((c) => [c.id, c]));

  const rows = plans.map((p) => {
    const own = days.filter((x) => x.planId === p.id);
    const d = own.map((x) => x.visitDate).sort();
    const locs = [...new Set(own.map((x) => x.clientSiteId))].map((id) => ({ id, label: sites.get(id) ?? "Site", n: own.filter((x) => x.clientSiteId === id).length }));
    const claim = p.claimId ? cl.get(p.claimId) : undefined;
    const range = d.length ? (d[0] === d[d.length - 1] ? fmtDate(d[0]) : `${fmtDate(d[0])} – ${fmtDate(d[d.length - 1])}`) : null;
    return { p, n: own.length, locs, claim, range, job: jobs.get(p.jobCodeId) };
  });

  return (
    <div>
      <PageHeader
        title="Site visits"
        subtitle="Tick the days you went to client sites on a calendar; the mileage and toll lines are created for you."
        actions={<LinkButton href="/site-visits/new" icon={Plus}>Plan site visits</LinkButton>}
      />
      {plans.length === 0 ? (
        <EmptyState icon={MapPin} title="No site visits planned yet" action={<LinkButton href="/site-visits/new" icon={Plus}>Plan site visits</LinkButton>}>
          Choose a job code, tick the days you visited each client site, and one mileage line per day is added to a claim for you.
        </EmptyState>
      ) : (
        <Card title="Your plans" description={`${plans.length} plan${plans.length === 1 ? "" : "s"}, newest first`} flush>
          <DesktopOnly>
            <Table head={["Job code", "Visits", { label: "Locations", className: "hidden md:table-cell" }, { label: "Vehicle", className: "hidden lg:table-cell" }, "Claim", ""]}>
              {rows.map(({ p, n, locs, claim, range, job }) => (
                <tr key={p.id} className="hover:bg-slate-50/60">
                  <Td>
                    <CellText primary={job?.code ?? "–"} secondary={`Plan created ${fmtTimestamp(p.createdAt)}`} />
                  </Td>
                  <Td className="whitespace-nowrap">
                    <div className="num font-medium text-slate-900">{n} day{n === 1 ? "" : "s"}</div>
                    {range ? <div className="mt-0.5 text-xs text-slate-500">{range}</div> : null}
                  </Td>
                  <Td className="hidden md:table-cell">
                    <ul className="space-y-0.5">
                      {locs.map((l) => (
                        <li key={l.id} className="text-slate-700">
                          {l.label} <span className="num text-xs text-slate-500">· {l.n} day{l.n === 1 ? "" : "s"}</span>
                        </li>
                      ))}
                    </ul>
                  </Td>
                  <Td className="hidden text-slate-700 lg:table-cell">{cats.get(p.categoryId)}</Td>
                  <Td>
                    {claim ? (
                      <div className="flex flex-col items-start gap-1">
                        <CellText href={`/claims/${claim.id}`} primary={claim.claimNo} />
                        <ClaimStatusBadge status={claim.status} />
                      </div>
                    ) : (
                      <span className="text-slate-400">–</span>
                    )}
                  </Td>
                  <Td className="w-px text-right">
                    {claim ? <LinkButton href={`/claims/${claim.id}`} size="sm" variant="secondary">Open claim</LinkButton> : null}
                  </Td>
                </tr>
              ))}
            </Table>
          </DesktopOnly>
          <MobileList>
            {rows.map(({ p, n, locs, claim, range, job }) => (
              <MobileItem
                key={p.id}
                href={claim ? `/claims/${claim.id}` : undefined}
                primary={`${job?.code ?? "–"} · ${n} day${n === 1 ? "" : "s"}`}
                secondary={[range, locs.map((l) => l.label).join(", "), cats.get(p.categoryId), `Plan created ${fmtTimestamp(p.createdAt)}`].filter(Boolean).join(" · ")}
                meta={claim ? <><span className="text-xs text-slate-600">{claim.claimNo}</span><ClaimStatusBadge status={claim.status} /></> : undefined}
                action={claim ? <LinkButton href={`/claims/${claim.id}`} size="sm" variant="secondary">Open claim</LinkButton> : null}
              />
            ))}
          </MobileList>
        </Card>
      )}
    </div>
  );
}
