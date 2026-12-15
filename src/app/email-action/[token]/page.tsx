import { eq } from "drizzle-orm";
import { CircleAlert, CircleCheck, Clock, CornerDownLeft, Link2Off, Lock, ShieldCheck, UserX } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { getDb } from "@/db";
import { checks, claimLines, claims, consumedTokens, users } from "@/db/schema";
import { canApprove, canGiveFinalApproval, needsLeadSignoff } from "@/lib/approvers";
import { devLoginEnabled, getSessionUser } from "@/lib/auth";
import { verifyActionToken } from "@/lib/email-actions";
import { fmtDate } from "@/lib/dates";
import { jobDisplay } from "@/lib/finance/common";
import { getOrganisation, logoUrl } from "@/lib/organisation";
import { rm } from "@/lib/money";
import { serverSecret } from "@/lib/server-secret";
import { Button, CheckBadge, LinkButton, Notice, Textarea, cx } from "@/components/ui";
import { confirmEmailAction, signInForEmailAction } from "./actions";

export const dynamic = "force-dynamic";

async function Shell({ children, signedInAs }: { children: React.ReactNode; signedInAs?: string }) {
  const db = await getDb();
  const org = await getOrganisation(db);
  return (
    <div className="flex min-h-screen flex-col items-center bg-canvas px-4 py-8 sm:py-14">
      <div className="mb-6 flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logoUrl(org)} alt={org.companyName} className="h-8 w-auto max-w-[10rem] object-contain" />
        <span className="h-5 w-px bg-slate-300" aria-hidden="true" />
        <span className="text-sm font-medium text-slate-500">Claims</span>
      </div>
      <main className="w-full max-w-lg">{children}</main>
      <p className="mt-6 flex max-w-lg items-center gap-1.5 text-center text-xs text-slate-500">
        <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {signedInAs ? `Signed in as ${signedInAs}. ` : ""}Each email button works once and expires after 7 days.
      </p>
    </div>
  );
}

function Panel({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cx("overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card", className)}>{children}</div>;
}

async function Message({ title, text, claimId, icon: I = CircleAlert, tone = "slate", signedInAs }: { title: string; text: string; claimId?: number | null; icon?: LucideIcon; tone?: "slate" | "amber"; signedInAs?: string }) {
  return (
    <Shell signedInAs={signedInAs}>
      <Panel className="px-6 py-8 text-center sm:px-10">
        <div className={cx("mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-full", tone === "amber" ? "bg-amber-50 text-amber-600" : "bg-slate-100 text-slate-500")}>
          <I className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="text-lg font-semibold text-slate-900">{title}</h1>
        <p className="mx-auto mt-1.5 max-w-sm text-sm text-slate-600">{text}</p>
        <div className="mt-6 flex justify-center">
          {claimId ? <LinkButton href={`/approvals/${claimId}`}>Open the claim</LinkButton> : <LinkButton href="/approvals">Open Axcelasia Claims</LinkButton>}
        </div>
      </Panel>
    </Shell>
  );
}

export default async function EmailActionPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string }> }) {
  const { token: raw } = await params;
  const token = decodeURIComponent(raw);
  const sp = await searchParams;
  const check = verifyActionToken(token, serverSecret());
  if (!check.ok && check.reason === "invalid") return <Message icon={Link2Off} title="This link does not work" text="The link is not valid. Please open the claim from Axcelasia Claims instead." />;
  const p = check.ok ? check.payload : check.payload;
  if (!check.ok) return <Message icon={Clock} tone="amber" title="This link has expired" text="Email buttons work for 7 days. Open the claim to approve or return it." claimId={p.c} />;

  const db = await getDb();
  const [used] = await db.select().from(consumedTokens).where(eq(consumedTokens.jti, p.j));
  if (used) return <Message icon={CircleCheck} title="This link was already used" text="Each email button works once. Open the claim to see what was decided." claimId={p.c} />;

  const [claim] = await db.select().from(claims).where(eq(claims.id, p.c));
  if (!claim) return <Message title="Claim not found" text="That claim no longer exists." />;

  const user = await getSessionUser();
  if (!user) {
    const [target] = await db.select().from(users).where(eq(users.id, p.a));
    const dev = devLoginEnabled();
    return (
      <Shell>
        <Panel className="px-6 py-8 sm:px-10">
          <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-brand-50 text-brand-600">
            <Lock className="h-5 w-5" aria-hidden="true" />
          </div>
          <h1 className="text-center text-lg font-semibold text-slate-900">Sign in to continue</h1>
          <p className="mx-auto mt-1.5 max-w-sm text-center text-sm text-slate-600">
            To {p.act === "approve" ? "approve" : "return"} {claim.claimNo} you need to be signed in{target ? ` as ${target.name}` : ""}. After signing in, click the button in your email again.
          </p>
          <div className="mt-6 space-y-2">
            <LinkButton size="lg" className="w-full" href={`/login?next=${encodeURIComponent(`/email-action/${token}`)}`}>
              Sign in
            </LinkButton>
            {dev && target ? (
              <form action={signInForEmailAction}>
                <input type="hidden" name="token" value={token} />
                <Button variant="ghost" className="w-full">
                  Sign in as {target.name} (local testing only)
                </Button>
              </form>
            ) : null}
          </div>
        </Panel>
      </Shell>
    );
  }
  if (user.id !== p.a) return <Message icon={UserX} tone="amber" signedInAs={user.name} title="This link is for someone else" text={`You are signed in as ${user.name}, but this link was sent to another approver. Sign in as the person who received the email.`} claimId={p.c} />;
  if (claim.status !== "with_approver") return <Message icon={CircleCheck} signedInAs={user.name} title="Nothing to do" text="This claim is no longer waiting for approval." claimId={p.c} />;
  if (!(await canApprove(db, user, claim))) return <Message signedInAs={user.name} title="You cannot decide this claim" text="You are no longer an approver for this claim." claimId={p.c} />;

  const lines = await db.select().from(claimLines).where(eq(claimLines.claimId, claim.id));
  const order = { red: 0, amber: 1, green: 2 } as const;
  const flags = (await db.select().from(checks).where(eq(checks.claimId, claim.id))).filter((c) => c.result !== "green").sort((a, b) => order[a.result] - order[b.result]);
  const [claimant] = await db.select().from(users).where(eq(users.id, claim.claimantId));
  const job = await jobDisplay(db, user, claim.jobCodeId);
  const recommend = p.act === "approve" && (await needsLeadSignoff(db, claim)) && !(await canGiveFinalApproval(db, user, claim));
  const redCount = flags.filter((f) => f.result === "red").length;
  const approve = p.act === "approve";
  const preparedBy = claim.preparedById ? (await db.select().from(users).where(eq(users.id, claim.preparedById)))[0]?.name ?? "a delegate" : null;

  return (
    <Shell signedInAs={user.name}>
      {sp.error ? <Notice tone="error" title="Not saved">{sp.error}</Notice> : null}
      <Panel>
        <div className="px-6 pb-5 pt-6 sm:px-8">
          <div className="text-sm font-medium text-slate-500">{approve ? (recommend ? "Recommend for approval" : "Approve claim") : "Return for correction"}</div>
          <h1 className="mt-0.5 text-xl font-semibold tracking-tight text-slate-900">{claim.claimNo}</h1>
          {claim.title ? <p className="mt-0.5 text-sm text-slate-600">{claim.title}</p> : null}
          <div className="mt-5 flex items-end justify-between gap-4 rounded-xl bg-slate-50 px-4 py-3.5">
            <div className="min-w-0">
              <div className="truncate font-medium text-slate-900">{claimant?.name}</div>
              <div className="truncate text-xs text-slate-500">{preparedBy ? `Prepared by ${preparedBy}` : claimant?.title ?? "Staff"}</div>
            </div>
            <div className="text-right">
              <div className="text-xs text-slate-500">Claimable</div>
              <div className="num text-xl font-semibold tracking-tight text-slate-900">{rm(claim.totalClaimable)}</div>
            </div>
          </div>
          <dl className="mt-4 grid grid-cols-[6rem_minmax(0,1fr)] sm:grid-cols-[7rem_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
            <dt className="text-slate-500">Project</dt>
            <dd className="text-slate-900">{job ? `${job.code} · ${job.confidentialHidden ? job.name : `${job.client}, ${job.name}`}` : "Staff benefit"}</dd>
            <dt className="text-slate-500">Submitted</dt>
            <dd className="text-slate-900">{fmtDate(claim.submittedAt)}</dd>
            <dt className="text-slate-500">Lines</dt>
            <dd className="text-slate-900">{lines.length}</dd>
          </dl>
        </div>

        <div className="border-t border-slate-100 px-6 py-4 sm:px-8">
          {flags.length ? (
            <>
              <div className="mb-2 text-sm font-medium text-slate-700">Flags on this claim ({flags.length})</div>
              <ul className="space-y-1.5 text-sm">
                {flags.slice(0, 6).map((f) => (
                  <li key={f.id} className="flex items-start gap-2">
                    <CheckBadge result={f.result} />
                    <span className="text-slate-700">{f.message}</span>
                  </li>
                ))}
              </ul>
              {flags.length > 6 ? <p className="mt-1.5 text-xs text-slate-500">And {flags.length - 6} more. Open the claim to see them all.</p> : null}
            </>
          ) : (
            <p className="flex items-center gap-2 text-sm text-slate-600">
              <CheckBadge result="green" /> No problems found by the automatic checks.
            </p>
          )}
        </div>

        <form action={confirmEmailAction} className="border-t border-slate-100 bg-slate-50/60 px-6 py-5 sm:px-8">
          <input type="hidden" name="token" value={token} />
          {approve ? (
            <p className="mb-4 text-sm text-slate-600">
              {recommend
                ? "This claim is above the sign-off limit: your approval is recorded as a recommendation and the engagement lead is asked for the final approval."
                : "Every line will be approved at its claimable amount."}{" "}
              To change amounts or reject single lines, open the full claim.
            </p>
          ) : null}
          <label className="block text-sm">
            <span className="mb-1.5 block font-medium text-slate-700">
              {approve ? "Comment" : "What needs correcting?"}
              {!approve || redCount > 0 ? <span className="ml-0.5 text-red-600" aria-hidden="true">*</span> : <span className="ml-1 font-normal text-slate-400">(optional)</span>}
            </span>
            <Textarea
              name="comment"
              rows={3}
              required={!approve || redCount > 0}
              placeholder={approve ? (redCount ? "Why the flagged lines are acceptable" : "") : "Tell the claimant what to fix"}
            />
            {approve && redCount ? (
              <span className="mt-1 block text-xs text-red-700">
                {redCount} problem flag{redCount === 1 ? "" : "s"} on this claim: a comment is required to approve.
              </span>
            ) : null}
          </label>
          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
            <LinkButton variant="ghost" href={`/approvals/${claim.id}`}>
              Open the full claim
            </LinkButton>
            <Button size="lg" icon={approve ? ShieldCheck : CornerDownLeft} className="w-full sm:w-auto">
              {approve ? (recommend ? "Confirm recommendation" : `Approve ${rm(claim.totalClaimable)}`) : "Return to claimant"}
            </Button>
          </div>
        </form>
      </Panel>
    </Shell>
  );
}
