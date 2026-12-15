import { describe, expect, it } from "vitest";
import { signActionToken, verifyActionToken } from "@/lib/email-actions";
import { buildEmail } from "@/lib/microsoft/email-template";
import { groupApprovedByJob, summaryMessage } from "./summary-grouping";
import { reversalReason, reversalRef } from "./reversal";
import { rollupByLead, rollupByStream, type RecoveryRow } from "./recovery";

describe("email action tokens", () => {
  const now = 1_000_000;
  const t = signActionToken({ claimId: 5, approverId: 3, action: "approve" }, "s3cret", now, "jti1");
  it("verifies", () => {
    const v = verifyActionToken(t, "s3cret", now + 1000);
    expect(v.ok && v.payload).toMatchObject({ c: 5, a: 3, act: "approve", j: "jti1" });
  });
  it("rejects tampering and wrong secret", () => {
    expect(verifyActionToken(t + "x", "s3cret", now).ok).toBe(false);
    expect(verifyActionToken(t, "other", now).ok).toBe(false);
    const [b, m] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ c: 6, a: 3, act: "approve", exp: now + 9e9, j: "jti1" })).toString("base64url");
    expect(verifyActionToken(`${forged}.${m}`, "s3cret", now).ok).toBe(false);
    expect(b.length).toBeGreaterThan(5);
  });
  it("expires after 7 days", () => {
    expect(verifyActionToken(t, "s3cret", now + 7 * 864e5 - 1).ok).toBe(true);
    const e = verifyActionToken(t, "s3cret", now + 7 * 864e5 + 1);
    expect(!e.ok && e.reason).toBe("expired");
  });
  it("email carries the buttons", () => {
    const e = buildEmail({ name: "A B", message: "m", url: null, actions: [{ label: "Approve", url: "http://x/y" }] });
    expect(e.html).toContain("Approve");
    expect(e.text).toContain("Approve: http://x/y");
  });
});

describe("daily summary grouping", () => {
  it("groups per job code", () => {
    const g = groupApprovedByJob([
      { jobCode: "B-1", claimNo: "C1", total: 10.1, ageDays: 2 },
      { jobCode: "A-1", claimNo: "C2", total: 5, ageDays: 9 },
      { jobCode: "B-1", claimNo: "C3", total: 20.2, ageDays: 5 },
    ]);
    expect(g).toEqual([{ jobCode: "A-1", count: 1, total: 5, oldestDays: 9 }, { jobCode: "B-1", count: 2, total: 30.3, oldestDays: 5 }]);
    expect(summaryMessage(g)).toContain("B-1: 2 claims, RM 30.30");
  });
});

describe("reversal", () => {
  it("amount changed", () => expect(reversalReason({ posted: 100, shouldBe: 80, glChanged: false })).toContain("changed"));
  it("no longer approved", () => expect(reversalReason({ posted: 100, shouldBe: 0, glChanged: false })).toContain("no longer"));
  it("GL code changed", () => expect(reversalReason({ posted: 100, shouldBe: 100, glChanged: true })).toContain("GL account"));
  it("undoing paid alone is not a reason", () => expect(reversalReason({ posted: 100, shouldBe: 100 })).toBeNull());
  it("nothing", () => {
    expect(reversalReason({ posted: 100, shouldBe: 100, glChanged: false })).toBeNull();
    expect(reversalReason({ posted: 0, shouldBe: 5, glChanged: true })).toBeNull();
  });
  it("reference", () => expect(reversalRef("CLM-1", 2)).toBe("Reversal of CLM-1 line 2"));
});

describe("recovery roll-ups", () => {
  const row = (o: Partial<RecoveryRow>): RecoveryRow => ({ jobId: 1, code: "J", jobName: "", clientId: 1, clientName: "C", streamId: 1, streamName: "S", leadIds: [], leadNames: [], basis: "percent_fee", fee: 100, cost: 10, billable: 10, billed: 5, stillToBill: 5, notRecoverable: 0, rate: 50, margin: -5, warning: false, ...o });
  it("by stream and lead", () => {
    const rows = [row({ jobId: 1, leadIds: [1, 2], leadNames: ["D", "E"] }), row({ jobId: 2, streamId: 2, streamName: "T", leadIds: [1], leadNames: ["D"] })];
    expect(rollupByStream(rows).map((r) => [r.label, r.jobs, r.cost])).toEqual([["C › S", 1, 10], ["C › T", 1, 10]]);
    expect(rollupByLead(rows).map((r) => [r.label, r.jobs])).toEqual([["D", 2], ["E", 1]]);
  });
});
