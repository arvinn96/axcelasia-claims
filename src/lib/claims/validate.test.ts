import { describe, expect, it } from "vitest";
import { expenseDateProblem, isRealDate, parseId } from "./validate";
import { sameClaimDuplicates } from "./duplicates";

describe("isRealDate", () => {
  it("accepts real dates", () => {
    expect(isRealDate("2026-12-10")).toBe(true);
    expect(isRealDate("2028-02-29")).toBe(true);
    expect(isRealDate("2026-04-30")).toBe(true);
  });
  it("rejects impossible or malformed dates", () => {
    for (const d of ["2026-11-31", "2026-13-45", "2026-02-29", "2026-00-10", "2026-12-00", "2026-1-5", "", "abc", "2026-12-10T00:00"]) expect(isRealDate(d)).toBe(false);
    expect(isRealDate(null)).toBe(false);
    expect(isRealDate(20261210)).toBe(false);
  });
});

describe("parseId", () => {
  it("accepts only positive whole numbers", () => {
    expect(parseId("12")).toBe(12);
    for (const v of ["0", "-1", "1.5", "abc", "", null, undefined, "99999999999"]) expect(parseId(v)).toBeNull();
  });
});

describe("expenseDateProblem", () => {
  it("rejects future dates and, for benefits, dates over a year old", () => {
    expect(expenseDateProblem("2026-12-11", "2026-12-10", false)).toContain("future");
    expect(expenseDateProblem("2026-12-10", "2026-12-10", false)).toBeNull();
    expect(expenseDateProblem("2025-12-09", "2026-12-10", true)).toContain("one year");
    expect(expenseDateProblem("2025-12-10", "2026-12-10", true)).toBeNull();
    expect(expenseDateProblem("2024-01-01", "2026-12-10", false)).toBeNull();
    expect(expenseDateProblem("2026-11-31", "2026-12-10", false)).toContain("real date");
  });
});

describe("sameClaimDuplicates", () => {
  const base = { expenseDate: "2026-12-01", categoryId: 1, amountMyr: 10, quantity: null, clientSiteId: null };
  it("flags lines with the same date, category, amount and site", () => {
    const d = sameClaimDuplicates([{ id: 1, ...base }, { id: 2, ...base }, { id: 3, ...base, amountMyr: 11 }, { id: 4, ...base, clientSiteId: 5 }]);
    expect([...d].sort()).toEqual([1, 2]);
  });
  it("treats different quantity or date as different", () => {
    expect(sameClaimDuplicates([{ id: 1, ...base, quantity: 3 }, { id: 2, ...base, quantity: 4 }, { id: 3, ...base, expenseDate: "2026-12-02" }]).size).toBe(0);
  });
});
