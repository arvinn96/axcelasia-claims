import { describe, expect, it } from "vitest";
import {
  ageingBucket,
  billableForBasis,
  costWarning,
  itemisedLineBillable,
  marginOnExpenses,
  recoveryRate,
  stillToBill,
} from "./billing";
import { isRealDate } from "./common";
import { csvCell, toCsv } from "./csv";
import { invoiceProposal } from "./invoice-proposal";

describe("itemised billing", () => {
  it("proposes the price of the selected invoice lines and preserves the other billing bases", () => {
    const selected = [{ billable: 21.60 }, { billable: 21.60 }];
    expect(invoiceProposal("itemised", 288.40, selected)).toBe(43.20);
    expect(invoiceProposal("itemised", 288.40, [])).toBe(0);
    expect(invoiceProposal("fixed", 288.40, selected)).toBe(288.40);
    expect(invoiceProposal("percent_fee", 288.40, selected)).toBe(288.40);
  });
  it("uses the client rate per km", () => {
    expect(itemisedLineBillable({ amount: 19.2, quantity: 24, unit: "km", clientRate: 0.9, markupPercent: 0 })).toBe(21.6);
  });
  it("bills only the approved units when the approver reduced a km line", () => {
    // 24 km claimed at RM 0.80 = 19.20; approver cut it to 9.60 = 12 km; client rate 0.90 -> 10.80
    expect(itemisedLineBillable({ amount: 9.6, quantity: 24, unit: "km", unitRate: 0.8, clientRate: 0.9, markupPercent: 0 })).toBe(10.8);
    expect(itemisedLineBillable({ amount: 0, quantity: 24, unit: "km", unitRate: 0.8, clientRate: 0.9, markupPercent: 0 })).toBe(0);
    expect(itemisedLineBillable({ amount: 19.2, quantity: 24, unit: "km", unitRate: 0.8, clientRate: 0.9, markupPercent: 0 })).toBe(21.6);
  });
  it("uses cost plus markup when there is no unit rate", () => {
    expect(itemisedLineBillable({ amount: 100, quantity: null, unit: "amount", clientRate: null, markupPercent: 15 })).toBe(115);
  });
  it("falls back to markup for unit categories without a client rate", () => {
    expect(itemisedLineBillable({ amount: 120, quantity: 2, unit: "days", clientRate: null, markupPercent: 10 })).toBe(132);
  });
});

describe("billable by basis", () => {
  it("percent of fee", () => {
    expect(billableForBasis({ basis: "percent_fee", engagementFee: 500000, percent: 4, fixedAmount: null, itemisedTotal: 0 })).toBe(20000);
    expect(billableForBasis({ basis: "percent_fee", engagementFee: null, percent: 4, fixedAmount: null, itemisedTotal: 0 })).toBe(0);
  });
  it("itemised, fixed, not billable", () => {
    expect(billableForBasis({ basis: "itemised", engagementFee: 1, percent: 4, fixedAmount: null, itemisedTotal: 312.456 })).toBe(312.46);
    expect(billableForBasis({ basis: "fixed", engagementFee: 1, percent: 4, fixedAmount: 5000, itemisedTotal: 99 })).toBe(5000);
    expect(billableForBasis({ basis: "not_billable", engagementFee: 1, percent: 4, fixedAmount: 5000, itemisedTotal: 99 })).toBe(0);
  });
});

describe("recovery maths", () => {
  it("still to bill never goes below zero", () => {
    expect(stillToBill(1000, 400, 100)).toBe(500);
    expect(stillToBill(1000, 900, 300)).toBe(0);
  });
  it("recovery rate and margin", () => {
    expect(recoveryRate(90, 120)).toBe(75);
    expect(recoveryRate(10, 0)).toBeNull();
    expect(marginOnExpenses(90, 120)).toBe(-30);
  });
  it("cost warning only on the percent basis", () => {
    expect(costWarning("percent_fee", 800, 1000, 80)).toBe(true);
    expect(costWarning("percent_fee", 799.99, 1000, 80)).toBe(false);
    expect(costWarning("itemised", 900, 1000, 80)).toBe(false);
    expect(costWarning("percent_fee", 10, 0, 80)).toBe(false);
  });
  it("ageing buckets", () => {
    expect([0, 30, 31, 60, 61, 90, 91].map(ageingBucket)).toEqual([0, 0, 1, 1, 2, 2, 3]);
  });
});

describe("csv", () => {
  it("quotes cells that need it", () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell(null)).toBe("");
    expect(csvCell("=HYPERLINK(\"x\")")).toBe('"\'=HYPERLINK(""x"")"');
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell("@a")).toBe("'@a");
    expect(csvCell("-cmd")).toBe("'-cmd");
    expect(csvCell("\tx")).toBe("'\tx");
    expect(csvCell(-12.5)).toBe("-12.5");
    expect(csvCell("-12.50")).toBe("-12.50");
    expect(toCsv([["a", 1], ["b,c", 2.5]])).toBe('a,1\r\n"b,c",2.5\r\n');
  });
});

describe("isRealDate", () => {
  it("accepts real dates only", () => {
    expect(isRealDate("2026-12-10")).toBe(true);
    expect(isRealDate("2028-02-29")).toBe(true);
    expect(isRealDate("2026-02-30")).toBe(false);
    expect(isRealDate("2026-13-01")).toBe(false);
    expect(isRealDate("2026-1-1")).toBe(false);
    expect(isRealDate("")).toBe(false);
  });
});
