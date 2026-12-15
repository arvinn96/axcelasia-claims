import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { Check } from "lucide-react";
import { getDb } from "@/db";
import { advances, users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { fmtDate, today } from "@/lib/dates";
import { fmtTimestamp } from "@/lib/timestamps";
import { rm } from "@/lib/money";
import { jobDisplay, parseId } from "@/lib/finance/common";
import { daysLabel, daysSince, initials } from "@/lib/finance/display";
import { Badge, Button, Card, Field, KeyValues, Notice, PageHeader, Textarea, type BadgeColor } from "@/components/ui";
import { decideAdvance } from "../../actions";

const STATUS: Record<string, { label: string; color: BadgeColor }> = {
  pending: { label: "Waiting for approval", color: "blue" },
  approved: { label: "Approved, not yet paid", color: "amber" },
  rejected: { label: "Rejected", color: "red" },
  paid: { label: "Paid", color: "purple" },
  settled: { label: "Settled", color: "green" },
};

export default async function AdvanceReview({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const user = await requireUser();
  const id = parseId((await params).id) ?? 0;
  const sp = await searchParams;
  const db = await getDb();
  const [adv] = id > 0 ? await db.select().from(advances).where(eq(advances.id, id)) : [];
  if (!adv) notFound();
  const [claimant] = await db.select().from(users).where(eq(users.id, adv.claimantId));
  if (!claimant) notFound();
  const isManager = claimant.reportsToId === user.id && claimant.id !== user.id;
  if (!isManager && !user.isAdmin && !user.isFinance) redirect("/forbidden");
  const job = await jobDisplay(db, user, adv.jobCodeId);
  const st = STATUS[adv.status] ?? { label: adv.status, color: "gray" as const };
  const canDecide = isManager && adv.status === "pending";

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        back={{ href: "/approvals", label: "Back to waiting for me" }}
        title="Advance request"
        meta={
          <>
            <Badge color={st.color} dot>
              {st.label}
            </Badge>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span>Requested {fmtTimestamp(adv.createdAt)}</span>
            {adv.status === "pending" ? (
              <>
                <span className="text-slate-300" aria-hidden="true">·</span>
                <span>Waiting {daysLabel(daysSince(adv.createdAt, today())).toLowerCase()}</span>
              </>
            ) : null}
          </>
        }
      />
      {sp.error ? <Notice tone="error" title="Your decision was not saved">{sp.error}</Notice> : null}
      <Card>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-50 text-sm font-semibold text-brand-700 ring-1 ring-brand-100" aria-hidden="true">
              {initials(claimant.name)}
            </span>
            <div>
              <div className="font-semibold text-slate-900">{claimant.name}</div>
              <div className="text-sm text-slate-500">{claimant.title ?? "Staff"}</div>
            </div>
          </div>
          <div className="sm:text-right">
            <div className="text-xs font-medium text-slate-500">Amount asked</div>
            <div className="num text-2xl font-semibold tracking-tight text-slate-900">{rm(adv.amount)}</div>
          </div>
        </div>
        <div className="mt-5 border-t border-slate-100 pt-4">
          <KeyValues
            cols={2}
            items={[
              { label: "Reason", value: adv.reason },
              { label: "Project", value: job ? job.code : "No project", hint: job ? (job.confidentialHidden ? job.name : `${job.client} · ${job.name}`) : undefined },
              adv.approverComment ? { label: "Manager's comment", value: adv.approverComment } : null,
              adv.paidDate ? { label: "Paid", value: fmtDate(adv.paidDate), hint: adv.paymentRef ?? undefined } : null,
            ]}
          />
        </div>
      </Card>
      {canDecide ? (
        <form action={decideAdvance}>
          <input type="hidden" name="advanceId" value={adv.id} />
          <Card
            title="Your decision"
            description="Once you approve, finance is told the advance is ready to pay."
            footer={
              <>
                <Button size="lg" name="decision" value="approve" icon={Check}>
                  Approve advance
                </Button>
                <Button name="decision" value="reject" variant="danger-outline" className="ml-auto">
                  Reject advance
                </Button>
              </>
            }
          >
            <Field label="Comment" hint="Required if you reject. The staff member sees it.">
              <Textarea name="comment" rows={3} />
            </Field>
          </Card>
        </form>
      ) : !isManager ? (
        <Notice tone="info">Only {claimant.name.split(" ")[0]}&apos;s line manager can approve or reject this advance.</Notice>
      ) : null}
    </div>
  );
}
