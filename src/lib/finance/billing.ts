import { and, desc, eq, inArray, lte } from "drizzle-orm";
import type { DB } from "@/db";
import {
  billingEntries,
  billingRateCards,
  claimLines,
  claims,
  clients,
  expenseCategories,
  jobCodes,
  streams,
  type JobCode,
} from "@/db/schema";
import { round2, sum } from "@/lib/money";
import { daysBetween } from "@/lib/dates";
import { getSetting } from "@/lib/settings";

export type Basis = "percent_fee" | "itemised" | "fixed" | "not_billable";

export const BASIS_LABEL: Record<Basis, string> = {
  percent_fee: "% of fee",
  itemised: "Itemised",
  fixed: "Fixed amount",
  not_billable: "Not billable",
};

// ------------------------------------------------------------ pure maths (no database)

/** Billable amount for one approved chargeable line under the itemised basis. */
export function itemisedLineBillable(input: {
  amount: number;
  quantity: number | null;
  unit: "amount" | "km" | "days";
  /** Staff rate per unit that produced the claimed amount. */
  unitRate?: number | null;
  clientRate: number | null;
  markupPercent: number;
}): number {
  const { amount, quantity, unit, clientRate, markupPercent, unitRate } = input;
  if ((unit === "km" || unit === "days") && clientRate !== null && quantity !== null) {
    // Bill the units the approver actually approved: approved amount / staff rate.
    const units = unitRate && unitRate > 0 ? Math.min(quantity, amount / unitRate) : quantity;
    return round2(units * clientRate);
  }
  return round2(amount * (1 + markupPercent / 100));
}

export function billableForBasis(input: {
  basis: Basis;
  engagementFee: number | null;
  percent: number;
  fixedAmount: number | null;
  itemisedTotal: number;
}): number {
  switch (input.basis) {
    case "percent_fee":
      return round2(((input.engagementFee ?? 0) * input.percent) / 100);
    case "itemised":
      return round2(input.itemisedTotal);
    case "fixed":
      return round2(input.fixedAmount ?? 0);
    default:
      return 0;
  }
}

export function stillToBill(billable: number, billed: number, notRecoverable: number): number {
  return round2(Math.max(0, billable - billed - notRecoverable));
}

/** billed / cost, as a percentage; null when there is no cost. */
export function recoveryRate(billed: number, cost: number): number | null {
  return cost > 0 ? round2((billed / cost) * 100) : null;
}

export function marginOnExpenses(billed: number, cost: number): number {
  return round2(billed - cost);
}

/** Cost warning under the % basis: cost has reached the warning percentage of what can be billed. */
export function costWarning(basis: Basis, cost: number, billable: number, warningPercent: number): boolean {
  if (basis !== "percent_fee" || billable <= 0) return false;
  return cost >= (billable * warningPercent) / 100;
}

export const AGEING_BUCKETS = ["0-30 days", "31-60 days", "61-90 days", "Over 90 days"] as const;
export function ageingBucket(days: number): 0 | 1 | 2 | 3 {
  if (days <= 30) return 0;
  if (days <= 60) return 1;
  if (days <= 90) return 2;
  return 3;
}

/** Days from a decision timestamp to a "YYYY-MM-DD" date. */
export function ageDays(decidedAt: Date | null, onDate: string): number {
  if (!decidedAt) return 0;
  const d = new Date(decidedAt.getTime() + 8 * 3600e3).toISOString().slice(0, 10);
  return Math.max(0, daysBetween(d, onDate));
}

// ------------------------------------------------------------------- database helpers

/** Client billing rate for a category: job -> client -> firm, latest effective_from <= onDate. */
export async function clientRate(
  db: DB,
  job: Pick<JobCode, "id" | "streamId">,
  categoryId: number,
  onDate: string,
): Promise<{ rate: number | null; markupPercent: number } | null> {
  const [stream] = await db.select().from(streams).where(eq(streams.id, job.streamId));
  const scopes: Array<{ level: "job" | "client" | "firm"; id: number | null }> = [
    { level: "job", id: job.id },
    { level: "client", id: stream?.clientId ?? null },
    { level: "firm", id: null },
  ];
  for (const s of scopes) {
    if (s.level !== "firm" && !s.id) continue;
    const rows = await db
      .select()
      .from(billingRateCards)
      .where(and(eq(billingRateCards.categoryId, categoryId), eq(billingRateCards.level, s.level), lte(billingRateCards.effectiveFrom, onDate)))
      .orderBy(desc(billingRateCards.effectiveFrom), desc(billingRateCards.id));
    const hit = rows.find((r) => (s.level === "firm" ? r.scopeId === null || r.scopeId === 0 : r.scopeId === s.id));
    if (hit) return { rate: hit.rate, markupPercent: hit.markupPercent };
  }
  return null;
}

export type BillableLine = {
  id: number;
  claimId: number;
  claimNo: string;
  claimantId: number;
  claimDecidedAt: Date | null;
  expenseDate: string;
  categoryId: number;
  categoryName: string;
  description: string | null;
  amountApproved: number;
  chargeable: boolean;
  billingStatus: "na" | "ready" | "billed" | "not_recoverable";
  quantity: number | null;
  unit: "amount" | "km" | "days";
  billable: number; // itemised value of this line (0 if not chargeable)
  rateNote: string;
};

export type Billable = {
  basis: Basis;
  cost: number;
  billable: number;
  billed: number;
  notRecoverable: number;
  stillToBill: number;
  readyLines: BillableLine[];
  lines: BillableLine[]; // every approved line on the job
  percent: number | null; // % basis only
};

/** All approved lines (claims approved or processed) for a job code. */
export async function approvedLinesForJob(db: DB, job: JobCode): Promise<BillableLine[]> {
  const rows = await db
    .select({ l: claimLines, c: claims, cat: expenseCategories })
    .from(claimLines)
    .innerJoin(claims, eq(claims.id, claimLines.claimId))
    .innerJoin(expenseCategories, eq(expenseCategories.id, claimLines.categoryId))
    .where(and(eq(claims.jobCodeId, job.id), inArray(claims.status, ["approved", "processed"]), eq(claimLines.lineStatus, "approved")))
    .orderBy(claimLines.expenseDate, claimLines.id);
  const out: BillableLine[] = [];
  for (const { l, c, cat } of rows) {
    const amount = l.amountApproved ?? 0;
    let billable = 0;
    let rateNote = "";
    if (job.billingBasis === "itemised" && l.chargeable) {
      const cr = await clientRate(db, job, l.categoryId, l.expenseDate);
      billable = itemisedLineBillable({ amount, quantity: l.quantity, unit: cat.unit, unitRate: l.unitRate, clientRate: cr?.rate ?? null, markupPercent: cr?.markupPercent ?? 0 });
      rateNote =
        (cat.unit === "km" || cat.unit === "days") && cr?.rate != null && l.quantity != null
          ? `${round2(l.unitRate && l.unitRate > 0 ? Math.min(l.quantity, amount / l.unitRate) : l.quantity)} x RM ${cr.rate.toFixed(2)}`
          : `cost + ${cr?.markupPercent ?? 0}%`;
    }
    out.push({
      id: l.id,
      claimId: c.id,
      claimNo: c.claimNo,
      claimantId: c.claimantId,
      claimDecidedAt: c.decidedAt,
      expenseDate: l.expenseDate,
      categoryId: l.categoryId,
      categoryName: cat.name,
      description: l.description,
      amountApproved: amount,
      chargeable: l.chargeable,
      billingStatus: l.billingStatus,
      quantity: l.quantity,
      unit: cat.unit,
      billable,
      rateNote,
    });
  }
  return out;
}

export async function computeBillable(db: DB, jobId: number): Promise<Billable> {
  const [job] = await db.select().from(jobCodes).where(eq(jobCodes.id, jobId));
  if (!job) throw new Error("Job code not found");
  const lines = await approvedLinesForJob(db, job);
  const cost = sum(lines.map((l) => l.amountApproved));
  const entries = await db.select().from(billingEntries).where(eq(billingEntries.jobCodeId, jobId));
  const billed = sum(entries.map((e) => e.amountBilled));
  const notRecoverable = sum(entries.map((e) => e.notRecoverableAmount));
  let percent: number | null = null;
  if (job.billingBasis === "percent_fee") {
    if (job.billingPercent !== null) percent = job.billingPercent;
    else {
      const [stream] = await db.select().from(streams).where(eq(streams.id, job.streamId));
      percent = await getSetting(db, "disbursement_percent", { jobCodeId: job.id, clientId: stream?.clientId });
    }
  }
  const billable = billableForBasis({
    basis: job.billingBasis,
    engagementFee: job.engagementFee,
    percent: percent ?? 0,
    fixedAmount: job.fixedBillingAmount,
    itemisedTotal: sum(lines.filter((l) => l.chargeable).map((l) => l.billable)),
  });
  return {
    basis: job.billingBasis,
    cost,
    billable,
    billed,
    notRecoverable,
    stillToBill: stillToBill(billable, billed, notRecoverable),
    readyLines: lines.filter((l) => l.billingStatus === "ready"),
    lines,
    percent,
  };
}

export type JobRow = { job: JobCode; clientId: number; clientName: string; streamName: string };

export async function jobsWithClient(db: DB): Promise<JobRow[]> {
  const rows = await db
    .select({ job: jobCodes, clientId: clients.id, clientName: clients.name, streamName: streams.name })
    .from(jobCodes)
    .innerJoin(streams, eq(streams.id, jobCodes.streamId))
    .innerJoin(clients, eq(clients.id, streams.clientId))
    .orderBy(jobCodes.code);
  return rows;
}
