import { describe, it, expect } from "vitest";
import { safeNext } from "./safe-next";

describe("safeNext", () => {
  it("keeps paths inside the system", () => {
    expect(safeNext("/email-action/abc")).toBe("/email-action/abc");
    expect(safeNext("/claims/5?x=1")).toBe("/claims/5?x=1");
  });
  it("refuses other sites and junk", () => {
    for (const bad of ["//evil.com", "https://evil.com", "/\\evil.com", "evil", "", null, 5, "/x?u=https://evil"]) expect(safeNext(bad)).toBe("/");
  });
});
