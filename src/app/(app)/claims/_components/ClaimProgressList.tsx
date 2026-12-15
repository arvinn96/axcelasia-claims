import { ArrowRight, FileText, Plus } from "lucide-react";
import type { Claim } from "@/db/schema";
import { Card, CellText, ClaimStatusBadge, EmptyState, LinkButton } from "@/components/ui";
import { fmtDate } from "@/lib/dates";
import { fmtTimestamp } from "@/lib/timestamps";
import { rm } from "@/lib/money";
import { ClaimSteps, claimStep } from "./ClaimSteps";

type ProgressClaim = Pick<Claim, "id" | "claimNo" | "title" | "status" | "totalClaimable" | "submittedAt" | "decidedAt" | "processedAt"> & {
  project: string;
  hasExpenses: boolean;
};

function claimActivity(claim: ProgressClaim) {
  if (claim.status === "draft") return claim.hasExpenses ? "Review your expenses before submitting" : "Add your first expense";
  if (claim.status === "returned") return "Make the requested changes and resubmit";
  if (claim.status === "approved") return "Awaiting payment";
  if (claim.status === "processed") {
    return claim.processedAt ? <>Payment date <time dateTime={claim.processedAt}>{fmtDate(claim.processedAt)}</time></> : null;
  }
  const timestamp = claim.status === "rejected" ? claim.decidedAt : claim.submittedAt;
  const label = claim.status === "rejected" ? "Decision recorded" : "First submitted";
  return timestamp ? <>{label} <time dateTime={timestamp.toISOString()}>{fmtTimestamp(timestamp)}</time></> : null;
}

const pageHref = (page: number) => page === 1 ? "/#claim-progress" : `/?claimsPage=${page}#claim-progress`;

export function ClaimProgressList({ rows, page, pageSize, total }: { rows: ProgressClaim[]; page: number; pageSize: number; total: number }) {
  const pages = Math.ceil(total / pageSize);
  return (
    <Card
      id="claim-progress"
      title="Claim progress"
      className="!mb-0 self-start"
      flush
      actions={total ? (
        <LinkButton href="/claims" size="sm" variant="ghost">View all claims <ArrowRight className="h-4 w-4" aria-hidden="true" /></LinkButton>
      ) : null}
      footer={pages > 1 ? (
        <nav aria-label="Claim progress pages" className="flex w-full flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-slate-600">Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total} claims</span>
          <div className="flex flex-wrap gap-2">
            {page > 1 ? <LinkButton href={pageHref(page - 1)} size="sm" variant="secondary">Previous</LinkButton> : null}
            {page < pages ? <LinkButton href={pageHref(page + 1)} size="sm" variant="secondary">Next</LinkButton> : null}
          </div>
        </nav>
      ) : null}
    >
      {rows.length === 0 ? (
        <div className="p-5">
          <EmptyState title="No claims yet" icon={FileText} action={<LinkButton href="/claims/new" icon={Plus}>New claim</LinkButton>}>
            Start a claim to track it here.
          </EmptyState>
        </div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {rows.map((claim) => {
            const title = claim.title?.trim() || claim.claimNo;
            const description = title === claim.claimNo ? claim.project : `${claim.claimNo} · ${claim.project}`;
            const action = claim.status === "returned" ? "Fix claim" : claim.status === "draft" ? "Continue" : "Open";
            const href = `/claims/${claim.id}`;
            const activity = claimActivity(claim);
            return (
              <li key={claim.id} className="min-w-0 px-4 py-4 sm:px-5">
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
                  <CellText href={href} primary={title} secondary={description} />
                  <LinkButton href={href} size="sm" variant="secondary" className="w-20 whitespace-nowrap" aria-label={`${action} ${claim.claimNo}`}>
                    {action}
                  </LinkButton>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                  <ClaimStatusBadge status={claim.status} />
                  {activity ? <span>{activity}</span> : null}
                  <span className="num sm:ml-auto">{rm(claim.totalClaimable)} claimable</span>
                </div>
                <ClaimSteps
                  current={claimStep(claim.status, claim.hasExpenses)}
                  rejected={claim.status === "rejected"}
                  ariaLabel={`Progress for ${claim.claimNo}`}
                  className="mt-3"
                />
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
