import { describe, expect, it } from "vitest";
import { holidayOn, implausibleDays, isRoundAmount, matchTollToVisits, placeMismatch, tollFindings, type Trip } from "./rule-checks";

const fmt = { date: (d: string) => d, rm: (n: number) => `RM ${n.toFixed(2)}` };

describe("round amounts", () => {
  it("flags 100 and up in steps of 50", () => {
    expect(isRoundAmount(100)).toBe(true);
    expect(isRoundAmount(150)).toBe(true);
    expect(isRoundAmount(50)).toBe(false);
    expect(isRoundAmount(120)).toBe(false);
    expect(isRoundAmount(100.5)).toBe(false);
  });
});

describe("public holidays", () => {
  const h = [{ date: "2026-12-25", name: "Christmas", scope: "National" }, { date: "2026-12-25", name: "State day", scope: "Selangor" }];
  it("finds national first", () => expect(holidayOn("2026-12-25", h)?.name).toBe("Christmas"));
  it("none otherwise", () => expect(holidayOn("2026-12-24", h)).toBeNull());
});

describe("daily km", () => {
  const trips: Trip[] = [
    { date: "2026-12-01", km: 400, jobCodeId: 1, siteId: 1 },
    { date: "2026-12-01", km: 250, jobCodeId: 2, siteId: null },
    { date: "2026-12-02", km: 100, jobCodeId: 1, siteId: 1 },
  ];
  it("sums across jobs", () => expect(implausibleDays(trips, ["2026-12-01", "2026-12-02"])).toEqual([{ date: "2026-12-01", km: 650 }]));
  it("exactly the limit is fine", () => expect(implausibleDays([{ date: "d", km: 600, jobCodeId: 1, siteId: null }], ["d"])).toEqual([]));
});

describe("toll lines", () => {
  const trips: Trip[] = [{ date: "2026-12-01", km: 40, jobCodeId: 1, siteId: 1 }, { date: "2026-12-03", km: 0, jobCodeId: 1, siteId: 2 }];
  it("flags a day with no trip on the job", () => {
    const f = tollFindings([{ lineId: 1, date: "2026-12-02", amount: 5, jobCodeId: 1 }, { lineId: 2, date: "2026-12-01", amount: 5, jobCodeId: 2 }], trips, fmt);
    expect(f.map((x) => [x.lineId, x.kind])).toEqual([[1, "no_trip"], [2, "no_trip"]]);
  });
  it("flags high toll for the km", () => {
    const f = tollFindings([{ lineId: 1, date: "2026-12-01", amount: 30, jobCodeId: 1 }], trips, fmt);
    expect(f).toHaveLength(1);
    expect(f[0].kind).toBe("high_for_km");
  });
  it("accepts a normal toll", () => expect(tollFindings([{ lineId: 1, date: "2026-12-01", amount: 15, jobCodeId: 1 }], trips, fmt)).toEqual([]));
  it("a small toll on a short trip is not flagged (needs more than RM 20)", () => expect(tollFindings([{ lineId: 1, date: "2026-12-03", amount: 15, jobCodeId: 1 }], trips, fmt)).toEqual([]));
});

describe("toll statement matching", () => {
  it("matches visit days and names the site", () => {
    const m = matchTollToVisits([{ date: "2026-12-02", amount: 5, description: "x" }, { date: "2026-12-04", amount: 5, description: "y" }], [{ date: "2026-12-02", siteId: 1, siteLabel: "Site 1" }], (d) => d);
    expect(m[0].label).toBe("matched to visit on 2026-12-02 at Site 1");
    expect(m[1]).toMatchObject({ matched: false, label: "no visit that day" });
  });
});

describe("place plausibility", () => {
  const ok = ["Site 1 Menara KL, Jalan Sultan Ismail, Kuala Lumpur", "Axcelasia Phileo Damansara"];
  it("flags Penang for a KL job", () => expect(placeMismatch(["Parking at Gurney Plaza, Penang"], ok)).toMatch(/Penang/));
  it("passes a local place", () => expect(placeMismatch(["Parking KLCC"], ok)).toBeNull());
  it("passes when nothing is named", () => expect(placeMismatch(["Parking"], ok)).toBeNull());
  it("cannot judge without site regions", () => expect(placeMismatch(["Penang"], ["Somewhere"])).toBeNull());
});
