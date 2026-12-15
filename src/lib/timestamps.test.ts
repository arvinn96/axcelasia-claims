import { describe, expect, it } from "vitest";
import { fmtTimestamp, reportTimestamp } from "./timestamps";

describe("Malaysia timestamps", () => {
  it("moves both the date and the time across local midnight", () => {
    const event = new Date("2026-12-09T16:07:19Z");
    expect(fmtTimestamp(event)).toBe("10 Dec 2026, 00:07 MYT");
    expect(reportTimestamp(event)).toBe("2026-12-10T00:07:19+08:00");
  });

  it("leaves missing event times blank in reports", () => {
    expect(reportTimestamp(null)).toBe("");
    expect(fmtTimestamp(undefined)).toBe("–");
  });
});
