import { describe, expect, it } from "vitest";
import { calcLine, CalcError, receiptRequired, type CalcRule } from "./calc";

const r = (ruleType: CalcRule["ruleType"], amount: number | null, clauseRef: string | null = null): CalcRule => ({ ruleType, amount, clauseRef });
const meal = { name: "Meal", unit: "amount" as const };
const km = { name: "Mileage claim (car)", unit: "km" as const };
const days = { name: "Subsistence allowance", unit: "days" as const };

describe("calcLine rates", () => {
  it("km x rate", () => {
    const x = calcLine({ category: km, rules: [r("rate_per_unit", 0.8)], quantity: 24 });
    expect(x.unitRate).toBe(0.8);
    expect(x.amountMyr).toBe(19.2);
    expect(x.amountClaimable).toBe(19.2);
    expect(x.calcNote).toContain("24 km");
  });
  it("days x rate", () => {
    const x = calcLine({ category: days, subtypeName: "Peninsular Malaysia", rules: [r("rate_per_unit", 60)], quantity: 3 });
    expect(x.amountMyr).toBe(180);
  });
  it("rounds to sen", () => {
    expect(calcLine({ category: km, rules: [r("rate_per_unit", 0.8)], quantity: 33.33 }).amountMyr).toBe(26.66);
  });
  it("missing rate is an error", () => {
    expect(() => calcLine({ category: km, rules: [], quantity: 10 })).toThrow(/No rate set for Mileage claim \(car\)/);
    expect(() => calcLine({ category: km, rules: [], quantity: 10 })).toThrow(CalcError);
  });
});

describe("calcLine caps", () => {
  it("per transaction", () => {
    const x = calcLine({ category: { name: "Entertainment", unit: "amount" }, rules: [r("cap_per_transaction", 300, "7.1")], amountRequested: 450 });
    expect(x.amountClaimable).toBe(300);
    expect(x.calcNote).toContain("capped to RM 300.00");
    expect(x.calcNote).toContain("clause 7.1");
  });
  it("per day uses prior usage", () => {
    const x = calcLine({ category: meal, rules: [r("cap_per_day", 60, "4.2")], amountRequested: 85 });
    expect(x.amountClaimable).toBe(60);
    expect(x.calcNote).toBe("Meal RM 85.00 capped to RM 60.00 (daily cap, clause 4.2)");
    const y = calcLine({ category: meal, rules: [r("cap_per_day", 60, "4.2")], amountRequested: 30, usage: { day: 45 } });
    expect(y.amountClaimable).toBe(15);
    expect(y.calcNote).toContain("RM 45.00 already claimed");
  });
  it("per month", () => {
    const x = calcLine({ category: { name: "Mobile phone", unit: "amount" }, rules: [r("cap_per_month", 150)], amountRequested: 100, usage: { month: 100 } });
    expect(x.amountClaimable).toBe(50);
    expect(x.calcNote).toContain("monthly cap");
  });
  it("per year, exhausted gives zero", () => {
    const rules = [r("cap_per_year", 1000, "9.1")];
    const med = { name: "Medical", unit: "amount" as const };
    expect(calcLine({ category: med, rules, amountRequested: 1200 }).amountClaimable).toBe(1000);
    expect(calcLine({ category: med, rules, amountRequested: 200, usage: { year: 1000 } }).amountClaimable).toBe(0);
    expect(calcLine({ category: med, rules, amountRequested: 200, usage: { year: 1200 } }).amountClaimable).toBe(0);
  });
  it("combined caps take the minimum", () => {
    const x = calcLine({
      category: meal,
      rules: [r("cap_per_transaction", 100), r("cap_per_day", 60), r("cap_per_month", 500)],
      amountRequested: 90,
      usage: { day: 20, month: 480 },
    });
    expect(x.amountClaimable).toBe(20);
    expect(x.calcNote).toContain("monthly cap");
  });
  it("no cap hit leaves amount", () => {
    const x = calcLine({ category: meal, rules: [r("cap_per_day", 60)], amountRequested: 20 });
    expect(x.amountClaimable).toBe(20);
    expect(x.cappedBy).toBeNull();
  });
  it("caps apply to km amount too", () => {
    const x = calcLine({ category: km, rules: [r("rate_per_unit", 1), r("cap_per_day", 30)], quantity: 50 });
    expect(x.amountMyr).toBe(50);
    expect(x.amountClaimable).toBe(30);
  });
});

describe("calcLine FX and not claimable", () => {
  it("converts at the fx rate", () => {
    const x = calcLine({ category: { name: "Airfare", unit: "amount" }, rules: [], amountRequested: 100, currency: "USD", fxRate: 4.45 });
    expect(x.amountMyr).toBe(445);
    expect(x.amountClaimable).toBe(445);
    expect(x.calcNote).toContain("USD 100.00");
  });
  it("cap applies after conversion", () => {
    const x = calcLine({ category: meal, rules: [r("cap_per_transaction", 300)], amountRequested: 100, currency: "USD", fxRate: 4.45 });
    expect(x.amountClaimable).toBe(300);
  });
  it("not claimable gives zero", () => {
    const x = calcLine({ category: { name: "Fines", unit: "amount" }, rules: [r("not_claimable", null, "8.2")], amountRequested: 50 });
    expect(x.amountMyr).toBe(50);
    expect(x.amountClaimable).toBe(0);
    expect(x.calcNote).toContain("not claimable");
    expect(x.calcNote).toContain("clause 8.2");
  });
});

describe("receiptRequired", () => {
  it("category setting or threshold", () => {
    expect(receiptRequired({ needsReceipt: true }, [], 1)).toBe(true);
    expect(receiptRequired({ needsReceipt: false }, [r("receipt_threshold", 20)], 15)).toBe(false);
    expect(receiptRequired({ needsReceipt: false }, [r("receipt_threshold", 20)], 25)).toBe(true);
    expect(receiptRequired({ needsReceipt: false }, [], 500)).toBe(false);
  });
});
