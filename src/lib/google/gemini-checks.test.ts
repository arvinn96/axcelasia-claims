import { describe, expect, it } from "vitest";
import { parseChecksResponse, relevantSections, buildChecksPrompt } from "./gemini-checks";
import { GeminiError } from "./gemini-parse";

const wrap = (text: string) => ({ candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }] });

describe("parseChecksResponse", () => {
  it("reads a fenced recorded answer and drops unknown lines", () => {
    const body = wrap('```json\n{"lines":[{"lineId":5,"policyFit":{"result":"Amber","reason":"Entertainment needs a guest list.","clause":"4.2"},"jobFit":{"result":"green","reason":"Fits."}},{"lineId":99,"policyFit":{"result":"red","reason":"x"}}]}\n```');
    const r = parseChecksResponse(body, [5, 6]);
    expect(r).toHaveLength(1);
    expect(r[0].policyFit).toEqual({ result: "amber", reason: "Entertainment needs a guest list.", clause: "4.2" });
    expect(r[0].jobFit?.result).toBe("green");
  });
  it("drops bad results and empty reasons", () => {
    const r = parseChecksResponse(wrap('{"lines":[{"lineId":1,"policyFit":{"result":"maybe","reason":"x"},"jobFit":{"result":"red","reason":"  "}}]}'), [1]);
    expect(r[0]).toEqual({ lineId: 1, policyFit: null, jobFit: null });
  });
  it("truncates long reasons", () => {
    const r = parseChecksResponse(wrap(JSON.stringify({ lines: [{ lineId: 1, policyFit: { result: "red", reason: "a".repeat(900) } }] })), [1]);
    expect(r[0].policyFit?.reason.length).toBe(300);
  });
  it("throws on non-JSON or wrong shape", () => {
    expect(() => parseChecksResponse(wrap("sorry"), [1])).toThrow(GeminiError);
    expect(() => parseChecksResponse(wrap('{"ok":true}'), [1])).toThrow(GeminiError);
  });
});

describe("relevantSections", () => {
  it("returns short text whole and picks matching paragraphs from long text", () => {
    expect(relevantSections("short", ["x"])).toBe("short");
    const long = ["Intro filler ".repeat(300), "Entertainment must have a guest list.", "Filler ".repeat(2000), "Parking is reimbursed with receipts."].join("\n\n");
    const out = relevantSections(long, ["Entertainment", "Parking"], 500);
    expect(out).toContain("guest list");
    expect(out).toContain("Parking is");
    expect(out.length).toBeLessThanOrEqual(500);
  });
});

describe("buildChecksPrompt", () => {
  it("includes policy text and lines", () => {
    const p = buildChecksPrompt({ policyTitle: "Policy v2", clauses: [{ clauseRef: "4.2", category: "Entertainment", text: "Needs a guest list" }], documentExcerpt: null, job: { code: "J1", name: "Job", client: "ACME", sites: ["KL"] }, lines: [{ lineId: 7, date: "2026-12-01", weekday: "Tuesday", category: "Parking", subtype: null, amountRm: 10, claimableRm: 10, quantity: null, description: "Penang", calcNote: null, receipts: [] }] });
    expect(p).toContain("Needs a guest list");
    expect(p).toContain("lineId 7");
    expect(p).toContain("ACME");
  });
});
