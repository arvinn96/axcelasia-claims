import type { PolicyRule } from "@/db/schema";
import { rm, round2 } from "@/lib/money";

/** Pure calculation of one claim line. No database access. */
export class CalcError extends Error {}

export type CalcRule = Pick<PolicyRule, "ruleType" | "amount" | "clauseRef">;

/** Claimable amounts already used by the same person, same category, in the same day / month / year. */
export type CalcUsage = { day: number; month: number; year: number };

export type CalcInput = {
  category: { name: string; unit: "amount" | "km" | "days" };
  subtypeName?: string | null;
  rules: CalcRule[];
  quantity?: number | null;
  amountRequested?: number | null;
  currency?: string | null;
  fxRate?: number | null;
  usage?: Partial<CalcUsage>;
};

export type CalcResult = {
  unitRate: number | null;
  amountMyr: number;
  amountClaimable: number;
  calcNote: string;
  cappedBy: string | null;
};

const clause = (r: CalcRule | undefined) => (r?.clauseRef ? `clause ${r.clauseRef}` : "");

export function calcLine(input: CalcInput): CalcResult {
  const { category, rules } = input;
  const label = input.subtypeName ? `${category.name} (${input.subtypeName})` : category.name;
  const find = (t: CalcRule["ruleType"]) => rules.find((r) => r.ruleType === t);
  const usage = { day: 0, month: 0, year: 0, ...(input.usage ?? {}) };

  let unitRate: number | null = null;
  let amountMyr: number;
  let baseNote: string;

  if (category.unit === "km" || category.unit === "days") {
    const rate = find("rate_per_unit");
    if (!rate || rate.amount === null || rate.amount === undefined) throw new CalcError(`No rate set for ${label}`);
    const qty = Number(input.quantity ?? 0);
    if (!(qty > 0)) throw new CalcError(`Enter how many ${category.unit} for ${label}`);
    unitRate = Number(rate.amount);
    amountMyr = round2(qty * unitRate);
    const unitWord = category.unit === "km" ? "km" : qty === 1 ? "day" : "days";
    baseNote = `${qty} ${unitWord} x ${rm(unitRate)} = ${rm(amountMyr)}`;
  } else {
    const requested = Number(input.amountRequested ?? 0);
    const fx = Number(input.fxRate ?? 1);
    if (!(requested >= 0)) throw new CalcError("Amount cannot be negative");
    if (!(fx > 0)) throw new CalcError("Exchange rate must be above zero");
    amountMyr = round2(requested * fx);
    const cur = input.currency && input.currency !== "MYR" ? input.currency : null;
    baseNote = cur ? `${cur} ${requested.toFixed(2)} x ${fx} = ${rm(amountMyr)}` : `${label} ${rm(amountMyr)}`;
  }

  const notClaimable = find("not_claimable");
  if (notClaimable) {
    const c = clause(notClaimable);
    return { unitRate, amountMyr, amountClaimable: 0, calcNote: `${label} is not claimable under the policy${c ? ` (${c})` : ""}`, cappedBy: "not claimable" };
  }

  // Remaining room under each cap, after what the person has already claimed.
  const limits: Array<{ remaining: number; name: string; rule: CalcRule; used: number }> = [];
  const tx = find("cap_per_transaction");
  if (tx?.amount != null) limits.push({ remaining: Number(tx.amount), name: "per-transaction cap", rule: tx, used: 0 });
  const day = find("cap_per_day");
  if (day?.amount != null) limits.push({ remaining: round2(Math.max(0, Number(day.amount) - usage.day)), name: "daily cap", rule: day, used: usage.day });
  const month = find("cap_per_month");
  if (month?.amount != null) limits.push({ remaining: round2(Math.max(0, Number(month.amount) - usage.month)), name: "monthly cap", rule: month, used: usage.month });
  const year = find("cap_per_year");
  if (year?.amount != null) limits.push({ remaining: round2(Math.max(0, Number(year.amount) - usage.year)), name: "yearly cap", rule: year, used: usage.year });

  let claimable = amountMyr;
  let tight: (typeof limits)[number] | null = null;
  for (const l of limits) {
    if (l.remaining < claimable) {
      claimable = l.remaining;
      tight = l;
    }
  }
  claimable = round2(claimable);

  if (!tight) return { unitRate, amountMyr, amountClaimable: claimable, calcNote: baseNote, cappedBy: null };

  const bits = [tight.name];
  if (tight.used > 0) bits.push(`${rm(tight.used)} already claimed`);
  const c = clause(tight.rule);
  if (c) bits.push(c);
  return {
    unitRate,
    amountMyr,
    amountClaimable: claimable,
    calcNote: `${baseNote} capped to ${rm(claimable)} (${bits.join(", ")})`,
    cappedBy: tight.name,
  };
}

/** Is a receipt required for this line? Category setting, or the receipt threshold rule exceeded. */
export function receiptRequired(category: { needsReceipt: boolean }, rules: CalcRule[], amountMyr: number): boolean {
  if (category.needsReceipt) return true;
  const t = rules.find((r) => r.ruleType === "receipt_threshold");
  return !!t && t.amount !== null && amountMyr > Number(t.amount);
}
