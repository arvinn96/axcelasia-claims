import { describe, it, expect } from "vitest";
import { receiptFacts, compareReceipt } from "./receipt-reading";

const fmt = (n: number, c: string) => `${c} ${n.toFixed(2)}`;
const sample = [
  { type: "supplier_name", mentionText: "PLUS Malaysia Berhad " },
  { type: "receipt_date", normalizedValue: { dateValue: { year: 2026, month: 12, day: 2 } } },
  { type: "total_amount", confidence: 0.97, normalizedValue: { moneyValue: { currencyCode: "MYR", units: "48", nanos: 500000000 } } },
  { type: "total_tax_amount", mentionText: "2.75" },
];

describe("receiptFacts", () => {
  it("reads supplier, date, total, currency and tax", () => {
    expect(receiptFacts(sample)).toEqual({ source: "google_docai", supplier: "PLUS Malaysia Berhad", date: "2026-12-02", total: 48.5, currency: "MYR", tax: 2.75, confidence: 0.97 });
  });
  it("handles a receipt with nothing readable", () => {
    expect(receiptFacts([]).total).toBeNull();
  });
});

describe("compareReceipt", () => {
  const facts = receiptFacts(sample);
  it("green when amount and date match", () => {
    expect(compareReceipt({ amountRequested: 48.5, currency: "MYR", expenseDate: "2026-12-02" }, [facts], fmt)?.result).toBe("green");
  });
  it("red when the line claims more than the receipt", () => {
    const r = compareReceipt({ amountRequested: 84, currency: "MYR", expenseDate: "2026-12-02" }, [facts], fmt);
    expect(r?.result).toBe("red");
    expect(r?.message).toContain("MYR 48.50");
  });
  it("amber when the date differs", () => {
    expect(compareReceipt({ amountRequested: 48.5, currency: "MYR", expenseDate: "2026-12-03" }, [facts], fmt)?.result).toBe("amber");
  });
  it("amber when the currency differs", () => {
    expect(compareReceipt({ amountRequested: 48.5, currency: "USD", expenseDate: "2026-12-02" }, [facts], fmt)?.result).toBe("amber");
  });
  it("nothing to say when no receipt was read", () => {
    expect(compareReceipt({ amountRequested: 10, currency: "MYR", expenseDate: "2026-12-02" }, [receiptFacts([])], fmt)).toBeNull();
  });
});
