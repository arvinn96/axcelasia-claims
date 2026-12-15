import { and, eq } from "drizzle-orm";
import type { DB } from "@/db";
import { approvals, checks, claimLines, claims, jobCodes, users, type ClaimLine, type User } from "@/db/schema";
import { audit, notify } from "@/lib/audit";
import { canApprove, canGiveFinalApproval, finalSignoffIds, needsLeadSignoff } from "@/lib/approvers";
import { approverEmailActions, notifyWithActions } from "@/lib/email-actions";
import { emitEvent } from "@/lib/events";
import { round2, sum } from "@/lib/money";
import { CONFLICT_MESSAGE, MAX_AMOUNT, UserError, inTx } from "@/lib/finance/common";
import { nowTimestamp } from "@/lib/finance/now";

export type DecisionAction = "approve" | "return" | "reject";
export type LineInput = { decision: "approve" | "reject"; amountRaw: string; remark: string };
export type DecisionOutcome = { outcome: "approved" | "recommended" | "returned" | "rejected"; message: string };

/** Change a claim only if it is still waiting for approval; otherwise abort the transaction. */
async function guardedClaimUpdate(tx: DB, claimId: number, set: Partial<typeof claims.$inferInsert>) {
  const changed = await tx
    .update(claims)
    .set(set)
    .where(and(eq(claims.id, claimId), eq(claims.status, "with_approver")))
    .returning({ id: claims.id });
  if (changed.length !== 1) throw new UserError(CONFLICT_MESSAGE);
}

/**
 * The approver's decision on a claim. Used by the review page and by the approve-from-email page, so
 * both apply exactly the same rules: permissions, red-flag comment, second sign-off above the threshold
 * (non-leads only record a recommendation), per-line amounts, billing status, notifications, events.
 * `lineInput` supplies the per-line choices from the review form; without it every line is approved at its claimable amount.
 */
export async function decideClaimCore(
  db: DB,
  user: User,
  claimId: number,
  opts: { action: DecisionAction; comment: string; lineInput?: (line: ClaimLine) => LineInput },
): Promise<DecisionOutcome> {
  const { action, comment } = opts;
  const [claim] = await db.select().from(claims).where(eq(claims.id, claimId));
  if (!claim) throw new UserError("Claim not found.");
  // Server-side authority check: never the claimant, only a listed approver.
  if (!(await canApprove(db, user, claim))) throw new UserError("You are not allowed to approve this claim.");
  if (claim.status !== "with_approver") throw new UserError("This claim is no longer waiting for approval.");
  const lines = await db.select().from(claimLines).where(eq(claimLines.claimId, claimId)).orderBy(claimLines.id);
  const [claimant] = await db.select().from(users).where(eq(users.id, claim.claimantId));
  const link = `/claims/${claim.id}`;

  if (action === "return") {
    if (!comment) throw new UserError("Please say what needs correcting.");
    await inTx(db, async (tx) => {
      await guardedClaimUpdate(tx, claimId, { status: "returned", updatedAt: nowTimestamp() });
      await tx.insert(approvals).values({ claimId, actorId: user.id, action: "return", comment });
      await audit(tx, user.id, "claim", claimId, "return", { status: claim.status }, { status: "returned", comment });
      await notify(tx, claim.claimantId, `${claim.claimNo} was returned for correction: ${comment}`, link);
      await emitEvent(tx, { type: "claim.returned", entity: "claim", entityId: claimId, actorId: user.id, payload: { claimNo: claim.claimNo, comment } });
    });
    return { outcome: "returned", message: `${claim.claimNo} was returned to ${claimant?.name ?? "the claimant"} for correction.` };
  }

  if (action === "reject") {
    if (!comment) throw new UserError("Please give a reason for rejecting this claim.");
    await inTx(db, async (tx) => {
      await guardedClaimUpdate(tx, claimId, { status: "rejected", totalApproved: 0, decidedAt: nowTimestamp(), decidedById: user.id, updatedAt: nowTimestamp() });
      await tx.update(claimLines).set({ lineStatus: "rejected", amountApproved: 0, billingStatus: "na" }).where(eq(claimLines.claimId, claimId));
      await tx.insert(approvals).values({ claimId, actorId: user.id, action: "reject", comment });
      await audit(tx, user.id, "claim", claimId, "reject", { status: claim.status }, { status: "rejected", comment });
      await notify(tx, claim.claimantId, `${claim.claimNo} was rejected: ${comment}`, link);
      await emitEvent(tx, { type: "claim.rejected", entity: "claim", entityId: claimId, actorId: user.id, payload: { claimNo: claim.claimNo, comment } });
    });
    return { outcome: "rejected", message: `${claim.claimNo} was rejected.` };
  }

  // ---- approve: per-line decisions
  const lineChecks = await db.select().from(checks).where(eq(checks.claimId, claimId));
  const redLines = new Set(lineChecks.filter((c) => c.result === "red" && c.claimLineId).map((c) => c.claimLineId!));
  type Decision = { id: number; approve: boolean; amount: number; remark: string | null };
  const decisions: Decision[] = lines.map((l) => {
    const inp = opts.lineInput?.(l) ?? { decision: "approve" as const, amountRaw: "", remark: "" };
    const amount = inp.decision === "reject" ? 0 : inp.amountRaw === "" ? l.amountClaimable : Number(inp.amountRaw);
    if (!Number.isFinite(amount) || amount < 0 || amount > MAX_AMOUNT) throw new UserError(`Approved amount for line ${l.expenseDate} must be a number, 0 or more.`);
    if (round2(amount) > l.amountClaimable) throw new UserError(`Approved amount for line ${l.expenseDate} cannot be more than the claimable amount (RM ${l.amountClaimable.toFixed(2)}).`);
    return { id: l.id, approve: inp.decision === "approve", amount: round2(amount), remark: inp.remark || null };
  });
  if (!decisions.some((d) => d.approve)) throw new UserError("Every line is rejected. Use Reject claim instead.");
  if (decisions.some((d) => d.approve && redLines.has(d.id)) && !comment) throw new UserError("A comment is required when you approve a line that has a problem flag.");

  if ((await needsLeadSignoff(db, claim)) && !(await canGiveFinalApproval(db, user, claim))) {
    // Recommend only; the engagement lead (or line manager) gives the final approval.
    const finals = await finalSignoffIds(db, claim);
    if (!finals.length) throw new UserError("Nobody is available to give the final approval for this claim. Please ask an administrator to add an engagement lead.");
    const alreadyRecommended = async (q: DB) => {
      const prior = await q.select().from(approvals).where(and(eq(approvals.claimId, claimId), eq(approvals.actorId, user.id), eq(approvals.action, "recommend")));
      return prior.some((p) => !claim.submittedAt || p.createdAt >= claim.submittedAt);
    };
    if (await alreadyRecommended(db)) throw new UserError("You have already recommended this claim.");
    const finalNames = (await db.select().from(users)).filter((u) => finals.includes(u.id) && u.id !== user.id).map((u) => u.name);
    await inTx(db, async (tx) => {
      await guardedClaimUpdate(tx, claimId, { updatedAt: nowTimestamp() });
      if (await alreadyRecommended(tx)) throw new UserError("You have already recommended this claim.");
      for (const d of decisions) await tx.update(claimLines).set({ amountApproved: d.amount, approverRemark: d.remark }).where(eq(claimLines.id, d.id));
      await tx.insert(approvals).values({ claimId, actorId: user.id, action: "recommend", comment: comment || null });
      await audit(tx, user.id, "claim", claimId, "recommend", { status: claim.status }, { status: "with_approver", recommendedTotal: sum(decisions.map((d) => d.amount)), comment });
      for (const id of finals) {
        if (id !== user.id)
          await notifyWithActions(
            tx,
            id,
            `${claim.claimNo} (${claimant?.name ?? "staff"}) is above the sign-off limit and needs your final approval. ${user.name} has recommended it.`,
            `/approvals/${claimId}`,
            approverEmailActions({ id: claimId }, id),
          );
      }
      // A26: tell the claimant it is waiting for final approval.
      await notify(tx, claim.claimantId, `${claim.claimNo} has been recommended by ${user.name} and is now waiting for final approval${finalNames.length ? " from " + finalNames.join(" or ") : ""}.`, link);
    });
    return { outcome: "recommended", message: `${claim.claimNo} recommended. It now waits for final approval.` };
  }

  const [job] = claim.jobCodeId ? await db.select().from(jobCodes).where(eq(jobCodes.id, claim.jobCodeId)) : [];
  const total = sum(decisions.filter((d) => d.approve).map((d) => d.amount));
  await inTx(db, async (tx) => {
    await guardedClaimUpdate(tx, claimId, { status: "approved", totalApproved: total, decidedAt: nowTimestamp(), decidedById: user.id, updatedAt: nowTimestamp() });
    for (const d of decisions) {
      const l = lines.find((x) => x.id === d.id)!;
      const billable = !!job && job.billable && job.billingBasis !== "not_billable";
      const ready = d.approve && l.chargeable && billable;
      await tx
        .update(claimLines)
        .set({ lineStatus: d.approve ? "approved" : "rejected", amountApproved: d.approve ? d.amount : 0, approverRemark: d.remark, billingStatus: ready ? "ready" : "na" })
        .where(eq(claimLines.id, d.id));
      if (d.approve && d.amount < l.amountClaimable)
        await tx.insert(approvals).values({ claimId, claimLineId: d.id, actorId: user.id, action: "adjust", comment: d.remark ?? `Approved RM ${d.amount.toFixed(2)} of RM ${l.amountClaimable.toFixed(2)}` });
      if (!d.approve) await tx.insert(approvals).values({ claimId, claimLineId: d.id, actorId: user.id, action: "adjust", comment: d.remark ?? "Line rejected" });
    }
    await tx.insert(approvals).values({ claimId, actorId: user.id, action: "approve", comment: comment || null });
    await audit(tx, user.id, "claim", claimId, "approve", { status: claim.status, totalClaimable: claim.totalClaimable }, { status: "approved", totalApproved: total, comment });
    await notify(tx, claim.claimantId, `${claim.claimNo} was approved for RM ${total.toFixed(2)}.`, link);
    const fin = await tx.select().from(users).where(and(eq(users.isFinance, true), eq(users.active, true)));
    for (const f of fin) await notify(tx, f.id, `${claim.claimNo} was approved (RM ${total.toFixed(2)}).`, `/approvals/${claimId}`);
    await emitEvent(tx, { type: "claim.approved", entity: "claim", entityId: claimId, actorId: user.id, payload: { claimNo: claim.claimNo, total, jobCodeId: claim.jobCodeId } });
  });
  return { outcome: "approved", message: `${claim.claimNo} approved for RM ${total.toFixed(2)}.` };
}
