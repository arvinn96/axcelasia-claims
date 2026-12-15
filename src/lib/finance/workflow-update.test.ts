import { describe, expect, it } from "vitest";
import type { PayrollRun } from "@/db/schema";
import { firstAvailableJobCode, jobCodePrefix } from "@/lib/admin/job-code-number";
import { mapsTestError } from "@/lib/google/maps";
import { explainHttpError } from "@/lib/google/gemini-parse";
import { netInvoiceAmount } from "./billing-net";
import { payrollCsv, payrollDay, payrollPeriod } from "./payroll";
import { payrollJournal } from "./payroll-gl";

describe("job code numbering", () => {
  it("takes the first vacant number for a shared prefix, even after old jobs outgrow three digits", () => {
    expect(jobCodePrefix("cédar", "Holding")).toBe("CED");
    expect(firstAvailableJobCode("CED", ["CED-001", "ced-003", "CED-1000", "OTHER-002"])).toBe("CED-002");
    expect(firstAvailableJobCode("CED", ["CED-002", "CED-003"])).toBe("CED-001");
  });
});

describe("invoice write-offs", () => {
  it("stores net and applies rounding before subtracting", () => {
    expect(netInvoiceAmount(1000, 200)).toBe(800);
    expect(netInvoiceAmount(100, 100)).toBe(0);
    expect(netInvoiceAmount(100, 100.01)).toBeNull();
    expect(netInvoiceAmount(0.3, 0.1)).toBe(0.2);
  });
});

describe("payroll list and journal", () => {
  const items = [
    { claimId: 1, claimantId: 6, claimNo: "CLM-01", employeeNo: "C06", staff: "=sample", jobCode: "CED-001", approvedAt: "2026-12-13T17:01:00.000Z", approved: 75, advanceOffset: 20, net: 55 },
    { claimId: 2, claimantId: 7, claimNo: "CLM-02", employeeNo: "C07", staff: "Sample staff", jobCode: null, approvedAt: null, approved: 20, advanceOffset: 0, net: 20 },
  ];
  const run: PayrollRun = {
    id: 1, createdById: 2, createdAt: new Date(), periodStart: null, periodEnd: null, items, downloadedAt: null,
    paidAt: null, paidById: null, paymentDate: null, paymentRef: "BANK-1", voidedAt: null, voidedOn: null, voidedById: null,
    voidReason: null, exportBatchId: null, reversalBatchId: null, payableCode: null, clearingCode: null,
  };

  it("uses Malaysia dates and safely includes the approved, offset and payable amounts", () => {
    expect(payrollDay(items[0].approvedAt!)).toBe("2026-12-14");
    expect(() => payrollPeriod("2026-12-15", "2026-12-14")).toThrow();
    expect(payrollCsv(run)).toContain("PAY-00001,C06,'=sample,CLM-01,CED-001,2026-12-14,75.00,20.00,55.00");
  });

  it("balances the payment and reversal without repeating expense lines", () => {
    const paid = payrollJournal(run, "2026-12-14", "2150", "BANK", false);
    expect(paid).toMatchObject({ total: 75, lineCount: 3 });
    expect(paid.csv).toContain("2150,Staff reimbursement CLM-01,55.00,");
    expect(paid.csv).toContain("BANK,Staff reimbursement PAY-00001,,75.00,");
    const reversal = payrollJournal(run, "2026-12-15", "2150", "BANK", true);
    expect(reversal.total).toBe(-75);
    expect(reversal.csv).toContain("2150,Payment reversal CLM-01,,55.00,");
    expect(reversal.csv).toContain("BANK,Payment reversal PAY-00001,75.00,,");
  });
});

describe("integration diagnostics", () => {
  it("distinguishes configuration from quota and does not expose provider response bodies", () => {
    expect(mapsTestError(403)).toMatch(/enable|permits/i);
    expect(mapsTestError(429)).toMatch(/quota/i);
    expect(explainHttpError(422, "provider supplied credential")).not.toContain("credential");
  });
});
