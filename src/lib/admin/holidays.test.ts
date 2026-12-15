import { describe, expect, it } from "vitest";
import { newHolidays } from "./holidays";
import { HOLIDAYS_2027 } from "./holidays-2027";

describe("holidays", () => {
  it("skips entries already present", () => {
    const first = newHolidays([], HOLIDAYS_2027);
    expect(first).toHaveLength(HOLIDAYS_2027.length);
    expect(newHolidays(first, HOLIDAYS_2027)).toHaveLength(0);
    expect(newHolidays([{ date: "2027-08-31", name: "national day", scope: "National" }], HOLIDAYS_2027)).toHaveLength(HOLIDAYS_2027.length - 1);
  });
  it("2027 list is well formed", () => {
    for (const h of HOLIDAYS_2027) expect(h.date).toMatch(/^2027-\d\d-\d\d$/);
  });
});
