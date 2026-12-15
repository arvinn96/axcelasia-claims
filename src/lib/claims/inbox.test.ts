import { describe, expect, it } from "vitest";
import { claimTargets, dedupeEntries, defaultTarget, matchPlannedTolls, parseTarget, tollEntries } from "./inbox";

const claims = [
  { id: 1, claimNo: "CLM-1", title: null, jobCodeId: 10, jobCode: "ABC-001" },
  { id: 2, claimNo: "CLM-2", title: "Trip", jobCodeId: 11, jobCode: "XYZ-002" },
  { id: 3, claimNo: "CLM-3", title: null, jobCodeId: null, jobCode: null },
];
const jobs = [{ id: 10, code: "ABC-001", name: "ABC" }, { id: 11, code: "XYZ-002", name: "XYZ" }];

describe("claimTargets", () => {
  it("is never empty, even with no claims and no jobs", () => {
    const t = claimTargets({ kind: "project", suggestedJobCode: null, claims: [], openJobs: [] });
    expect(t.map((x) => x.value)).toEqual(["new:benefit"]);
    expect(claimTargets({ kind: null, suggestedJobCode: null, claims: [], openJobs: [] }).length).toBe(1);
  });
  it("puts claims for the suggested job code first, then new claim for that job", () => {
    const t = claimTargets({ kind: "project", suggestedJobCode: "XYZ-002", claims, openJobs: jobs });
    expect(t.map((x) => x.value)).toEqual(["claim:2", "claim:1", "claim:3", "new:project:11", "new:project:10", "new:benefit"]);
  });
  it("puts benefit claims first for benefit documents", () => {
    const t = claimTargets({ kind: "benefit", suggestedJobCode: null, claims, openJobs: jobs });
    expect(t[0].value).toBe("claim:3");
    expect(t.find((x) => x.group === "new")!.value).toBe("new:benefit");
  });
  it("offers a new claim for each open job when no job code was suggested", () => {
    const t = claimTargets({ kind: "project", suggestedJobCode: null, claims: [], openJobs: jobs });
    expect(t.map((x) => x.value)).toEqual(["new:project:10", "new:project:11", "new:benefit"]);
  });
  it("preselects the first target that fits", () => {
    expect(defaultTarget(claimTargets({ kind: "project", suggestedJobCode: null, claims: [claims[2]], openJobs: jobs }))).toBe("new:project:10");
    expect(defaultTarget(claimTargets({ kind: "project", suggestedJobCode: "ABC-001", claims, openJobs: jobs }))).toBe("claim:1");
    expect(defaultTarget(claimTargets({ kind: "project", suggestedJobCode: null, claims: [], openJobs: [] }))).toBe("new:benefit");
  });
  it("parses values safely", () => {
    expect(parseTarget("claim:5")).toEqual({ type: "claim", claimId: 5 });
    expect(parseTarget("new:project:7")).toEqual({ type: "new-project", jobCodeId: 7 });
    expect(parseTarget("new:benefit")).toEqual({ type: "new-benefit" });
    expect(parseTarget("claim:5; drop")).toBeNull();
    expect(parseTarget("")).toBeNull();
  });
});

describe("dedupeEntries", () => {
  const e = (date: string, amount: number, kind: "toll" | "parking" | "other" = "toll") => ({ date, amount, kind, description: "x" });
  it("skips entries already claimed with the same date and amount", () => {
    const r = dedupeEntries([e("2026-12-02", 4.2), e("2026-12-02", 12, "parking"), e("2026-12-03", 4.2)], [{ date: "2026-12-02", amount: 4.2 }]);
    expect(r.add.map((x) => x.amount)).toEqual([12, 4.2]);
    expect(r.skipped).toHaveLength(1);
  });
  it("one existing line cancels only one of two identical entries", () => {
    const r = dedupeEntries([e("2026-12-02", 4.2), e("2026-12-02", 4.2)], [{ date: "2026-12-02", amount: 4.2 }]);
    expect(r.add).toHaveLength(1);
    expect(r.skipped).toHaveLength(1);
  });
  it("copes with floating point amounts", () => {
    expect(dedupeEntries([e("2026-12-02", 0.1 + 0.2)], [{ date: "2026-12-02", amount: 0.3 }]).skipped).toHaveLength(1);
  });
  it("keeps only toll and parking entries", () => {
    expect(tollEntries([e("2026-12-02", 1), e("2026-12-02", 2, "other"), e("2026-12-02", 3, "parking")]).map((x) => x.amount)).toEqual([1, 3]);
    expect(tollEntries(undefined)).toEqual([]);
  });
});

describe("matchPlannedTolls", () => {
  const e = (date: string, amount: number, kind: "toll" | "parking" = "toll") => ({ date, description: "PLUS", amount, kind });
  it("one planned line takes all of that day's tolls and uses the statement figure", () => {
    const r = matchPlannedTolls([e("2026-12-01", 6.1), e("2026-12-01", 6.3), e("2026-12-01", 4, "parking"), e("2026-12-02", 9)], [{ lineId: 1, date: "2026-12-01", amount: 12 }]);
    expect(r.matches).toHaveLength(1);
    expect(r.matches[0]).toMatchObject({ lineId: 1, plannedAmount: 12, amount: 12.4 });
    expect(r.rest.map((x) => x.amount)).toEqual([4, 9]);
  });
  it("several planned lines on one day take the closest charge each, one to one", () => {
    const r = matchPlannedTolls([e("2026-12-01", 20), e("2026-12-01", 5)], [{ lineId: 1, date: "2026-12-01", amount: 6 }, { lineId: 2, date: "2026-12-01", amount: 19 }]);
    expect(r.matches.map((m) => [m.lineId, m.amount])).toEqual([[1, 5], [2, 20]]);
    expect(r.rest).toEqual([]);
  });
  it("leaves lines alone when the statement has nothing for that day", () => {
    const r = matchPlannedTolls([e("2026-12-03", 7)], [{ lineId: 1, date: "2026-12-01", amount: 12 }]);
    expect(r.matches).toEqual([]);
    expect(r.rest).toHaveLength(1);
  });
});
