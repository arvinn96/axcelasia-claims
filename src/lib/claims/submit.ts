import { fmtDate, nowTimestamp } from "@/lib/dates";
import { and, eq } from "drizzle-orm";
import type { DB } from "@/db";
import { approvals, attachments, claimLines, claims, expenseCategories, glAccounts, jobCodeMembers, jobCodes, users, type User } from "@/db/schema";
import { audit } from "@/lib/audit";
import { approverEmailActions, notifyWithActions } from "@/lib/email-actions";
import { approverIdsForClaim } from "@/lib/approvers";
import { rulesFor } from "./policy";
import { receiptRequired } from "./calc";
import { recalcClaim } from "./service";
import { lineWindow, runChecks } from "./checks";
import { canEditClaim } from "./access";
import { benefitBalances } from "./balances";
import { emitEvent } from "@/lib/events";
import { rm, round2 } from "@/lib/money";

async function validateAndSubmit(db: DB, user: User, claimId: number) {
  const [claim] = await db.select().from(claims).where(eq(claims.id, claimId)).for("update");
  if (!claim) return { ok: false, errors: ["Claim not found."] } as const;
  if (!(await canEditClaim(db, user, claim))) return { ok: false, errors: ["This claim cannot be submitted by you in its current state."] } as const;

  const errors: string[] = [];
  const { errors: calcErrors } = await recalcClaim(db, claimId);
  for (const e of calcErrors) errors.push(e.message + ".");

  const lines = await db.select().from(claimLines).where(eq(claimLines.claimId, claimId));
  if (!lines.length) errors.push("Add at least one line before submitting.");

  const cats = new Map((await db.select().from(expenseCategories)).map((c) => [c.id, c]));
  const [claimant] = await db.select().from(users).where(eq(users.id, claim.claimantId));
  const [job] = claim.jobCodeId ? await db.select().from(jobCodes).where(eq(jobCodes.id, claim.jobCodeId)) : [];

  if (claim.jobCodeId) {
    if (!job) errors.push("The job code for this claim no longer exists.");
    else {
      const [m] = await db
        .select()
        .from(jobCodeMembers)
        .where(and(eq(jobCodeMembers.jobCodeId, job.id), eq(jobCodeMembers.userId, claim.claimantId)));
      if (!m) errors.push(`${claimant?.name ?? "The claimant"} is not a member of job code ${job.code}.`);
      const seen = new Set<string>();
      for (const l of lines) {
        const w = lineWindow(job, claim, l.expenseDate);
        if (!w.ok && !seen.has(w.reason)) {
          seen.add(w.reason);
          errors.push(w.reason);
        }
      }
    }
  }

  const atts = await db.select().from(attachments).where(and(eq(attachments.claimId, claimId), eq(attachments.status, "linked")));
  for (const l of lines) {
    const cat = cats.get(l.categoryId);
    if (!cat) continue;
    const rules = l.policyVersionId ? await rulesFor(db, l.policyVersionId, cat.id, l.subtypeId, claimant?.grade) : [];
    if (receiptRequired(cat, rules, l.amountMyr) && !atts.some((a) => a.claimLineId === l.id)) {
      errors.push(`A receipt is required for ${cat.name} on ${fmtDate(l.expenseDate)}.`);
    }
    if (!l.glAccountId) {
      errors.push(`Finance has not set a GL code for ${cat.name} yet.`);
    } else {
      const [gl] = await db.select().from(glAccounts).where(eq(glAccounts.id, l.glAccountId));
      if (!gl) errors.push(`Finance has not set a GL code for ${cat.name} yet.`);
    }
  }

  // Benefit lines may not ask for more than is left of the yearly / monthly limit (what other claims already use counts).
  if (!claim.jobCodeId) {
    const balanceCache = new Map<string, Awaited<ReturnType<typeof benefitBalances>>>();
    const running = new Map<string, number>();
    for (const l of [...lines].sort((a, b) => a.expenseDate.localeCompare(b.expenseDate) || a.id - b.id)) {
      const cat = cats.get(l.categoryId);
      if (!cat || cat.kind !== "benefit") continue;
      const monthKey = l.expenseDate.slice(0, 7);
      if (!balanceCache.has(monthKey)) balanceCache.set(monthKey, await benefitBalances(db, claim.claimantId, l.expenseDate));
      const bal = balanceCache.get(monthKey)!.find((b) => b.categoryId === cat.id);
      if (!bal) continue;
      const periodKey = `${cat.id}|${bal.period === "month" ? monthKey : l.expenseDate.slice(0, 4)}`;
      const earlier = running.get(periodKey) ?? 0;
      const left = round2(bal.remaining - earlier);
      if (l.amountMyr > left + 0.005) {
        errors.push(`${cat.name}: ${rm(l.amountMyr)} requested but ${rm(Math.max(0, left))} left ${bal.periodLabel} — reduce the amount or remove the line.`);
      }
      running.set(periodKey, earlier + l.amountMyr);
    }
  }

  const approverIds = await approverIdsForClaim(db, claim);
  if (!approverIds.length) errors.push("No approver is assigned for this claim. Please ask an administrator to assign an approver.");

  const unique = [...new Set(errors)];
  if (unique.length) return { ok: false, errors: unique } as const;

  const resubmit = claim.status === "returned";
  // Only one submit can win: the update must still see the status the claim had when we checked it.
  const moved = await db
    .update(claims)
    .set({ status: "with_approver", submittedAt: claim.submittedAt ?? nowTimestamp(), updatedAt: nowTimestamp() })
    .where(and(eq(claims.id, claimId), eq(claims.status, claim.status)))
    .returning({ id: claims.id });
  if (!moved.length) return { ok: false, errors: ["This claim was already submitted."] } as const;
  await db.insert(approvals).values({ claimId, actorId: user.id, action: "submit", comment: resubmit ? "Resubmitted after changes" : null });
  return { ok: true, claim, claimant, resubmit, approverIds } as const;
}

/** Hard rules and submission. Lock the claim while validating so edits cannot change checked lines before submission. */
export async function submitClaim(db: DB, user: User, claimId: number): Promise<{ ok: true } | { ok: false; errors: string[] }> {
  const result = await db.transaction((tx) => validateAndSubmit(tx as unknown as DB, user, claimId));
  if (!result.ok) return { ok: false, errors: [...result.errors] };
  const { claim, claimant, resubmit, approverIds } = result;
  await runChecks(db, claimId);
  // AI policy-fit and job-fit notes (only when Gemini is set up). Never blocks the submission.
  try {
    const { runAiChecks } = await import("./ai-checks");
    await runAiChecks(db, claimId);
  } catch {
    /* AI is optional */
  }
  const [fresh] = await db.select().from(claims).where(eq(claims.id, claimId));
  for (const id of approverIds) {
    // The email carries Approve and Return buttons (A26).
    await notifyWithActions(db, id, `${claimant?.name ?? "A colleague"} ${resubmit ? "resubmitted" : "submitted"} claim ${claim.claimNo} for your approval.`, `/approvals/${claimId}`, approverEmailActions({ id: claimId }, id));
  }
  await emitEvent(db, { type: "claim.submitted", entity: "claim", entityId: claimId, actorId: user.id, payload: { claimNo: claim.claimNo, resubmit, totalClaimable: fresh.totalClaimable } });
  await audit(db, user.id, "claim", claimId, resubmit ? "resubmit" : "submit", { status: claim.status }, { status: "with_approver", totalClaimable: fresh.totalClaimable });
  return { ok: true };
}
