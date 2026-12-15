import { describe, expect, it } from "vitest";
import { buildPrompt, explainHttpError, GeminiError, parseGeminiResponse, type ExtractContext } from "./gemini-parse";
import { parseRouteMeters, returnKm } from "./maps";
import { compareReceipt, geminiFacts, isComparable, storedReading } from "@/lib/claims/receipt-reading";

const ctx: ExtractContext = {
  today: "2026-12-10",
  categories: [
    { code: "MEALS", name: "Meals", kind: "project" },
    { code: "PARKING_TOLL", name: "Parking and toll", kind: "project" },
    { code: "ACCOM", name: "Accommodation", kind: "project", subtypes: ["Zone A", "Zone B"] },
  ],
  jobs: [{ code: "ABC-001", name: "ABC audit", client: "ABC Berhad", sites: ["HQ, Jalan Ampang"] }],
};
const wrap = (obj: unknown) => ({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: typeof obj === "string" ? obj : JSON.stringify(obj) }] } }] });

describe("parseGeminiResponse", () => {
  it("reads a good receipt", () => {
    const r = parseGeminiResponse(
      wrap({ documentType: "receipt", supplier: " Kopitiam KLCC ", date: "2026-12-03", total: 48.5, currency: "rm", tax: 2.75, categoryCode: "MEALS", subtypeName: null, suggestedJobCode: "ABC-001", description: "Lunch with client", confidence: 0.93, entries: [] }),
      ctx,
    );
    expect(r).toMatchObject({ documentType: "receipt", supplier: "Kopitiam KLCC", date: "2026-12-03", total: 48.5, currency: "MYR", tax: 2.75, categoryCode: "MEALS", suggestedJobCode: "ABC-001", confidence: 0.93, entries: [] });
  });

  it("nulls invalid fields instead of trusting them", () => {
    const r = parseGeminiResponse(
      wrap({ documentType: "spaceship", supplier: 12, date: "2026-02-31", total: -5, currency: "ringgit", tax: "abc", categoryCode: "CRYPTO", suggestedJobCode: "ZZZ-9", confidence: 7, entries: "none" }),
      ctx,
    );
    expect(r).toEqual({ documentType: "other", supplier: null, date: null, total: null, currency: null, tax: null, categoryCode: null, subtypeName: null, suggestedJobCode: null, description: null, confidence: 1, entries: [] });
  });

  it("accepts numeric strings, rejects NaN and infinity, and checks the subtype belongs to the category", () => {
    const r = parseGeminiResponse(wrap({ documentType: "hotel_folio", total: "320.40", tax: 1e12, date: "2026-12-01", categoryCode: "ACCOM", subtypeName: "zone b", confidence: -1 }), ctx);
    expect(r.total).toBe(320.4);
    expect(r.tax).toBeNull();
    expect(r.subtypeName).toBe("Zone B");
    expect(r.confidence).toBe(0);
    expect(parseGeminiResponse(wrap({ documentType: "receipt", categoryCode: "MEALS", subtypeName: "Zone A" }), ctx).subtypeName).toBeNull();
  });

  it("reads a statement with entries and drops bad ones", () => {
    const r = parseGeminiResponse(
      wrap({
        documentType: "toll_statement",
        total: 31.4,
        currency: "MYR",
        confidence: 0.8,
        entries: [
          { date: "2026-12-02", description: "Sungai Besi Plaza", amount: 4.2, kind: "toll" },
          { date: "2026-12-02", description: "KLCC car park", amount: 12, kind: "parking" },
          { date: "2026-12-04", description: "Top up", amount: 50, kind: "reload" },
          { date: "2026-13-04", description: "Bad date", amount: 3, kind: "toll" },
          { date: "2026-12-05", description: "Negative", amount: -3, kind: "toll" },
          { date: "2026-12-05", description: "Missing amount", kind: "toll" },
          "garbage",
        ],
      }),
      ctx,
    );
    expect(r.entries.map((e) => [e.date, e.amount, e.kind])).toEqual([["2026-12-02", 4.2, "toll"], ["2026-12-02", 12, "parking"], ["2026-12-04", 50, "other"]]);
  });

  it("handles fenced JSON", () => {
    expect(parseGeminiResponse(wrap("```json\n{\"documentType\":\"receipt\",\"total\":5}\n```"), ctx).total).toBe(5);
  });

  it("throws plain errors for garbage, empty and blocked answers", () => {
    expect(() => parseGeminiResponse(wrap("I cannot read this"), ctx)).toThrow(GeminiError);
    expect(() => parseGeminiResponse(wrap("[1,2]"), ctx)).toThrow(/expected format/);
    expect(() => parseGeminiResponse({ candidates: [] }, ctx)).toThrow(/empty/);
    expect(() => parseGeminiResponse({ promptFeedback: { blockReason: "SAFETY" } }, ctx)).toThrow(/declined/);
    expect(() => parseGeminiResponse(null, ctx)).toThrow(GeminiError);
  });
});

describe("prompt and errors", () => {
  it("lists categories and job codes", () => {
    const p = buildPrompt(ctx);
    expect(p).toContain("PARKING_TOLL");
    expect(p).toContain("ABC-001");
    expect(p).toContain("2026-12-10");
  });
  it("explains HTTP errors without a key", () => {
    expect(explainHttpError(400, "API key not valid. Please pass a valid API key.")).toMatch(/rejected the API key/);
    expect(explainHttpError(429, "x")).toMatch(/limit/);
    expect(explainHttpError(404, "x")).toMatch(/model/);
  });
});

describe("stored readings and receipt comparison", () => {
  const facts = geminiFacts(parseGeminiResponse(wrap({ documentType: "receipt", supplier: "Shell", date: "2026-12-03", total: 40, currency: "MYR", confidence: 0.9 }), ctx), "m", "2026-12-10T00:00:00Z");
  it("keeps the ReceiptFacts keys so compareReceipt works", () => {
    expect(facts.source).toBe("gemini");
    const fmt = (n: number, c: string) => `${c} ${n.toFixed(2)}`;
    expect(compareReceipt({ amountRequested: 40, currency: "MYR", expenseDate: "2026-12-03" }, [facts], fmt)?.result).toBe("green");
    expect(compareReceipt({ amountRequested: 55, currency: "MYR", expenseDate: "2026-12-03" }, [facts], fmt)?.result).toBe("red");
  });
  it("storedReading separates facts from failures", () => {
    expect(storedReading(facts).facts?.supplier).toBe("Shell");
    expect(storedReading({ source: "gemini", error: "boom" })).toEqual({ facts: null, error: "boom" });
    expect(storedReading(null)).toEqual({ facts: null, error: null });
    expect(storedReading({ foo: 1 })).toEqual({ facts: null, error: null });
  });
  it("statements are not compared with one line", () => {
    expect(isComparable({ documentType: "toll_statement" })).toBe(false);
    expect(isComparable({ documentType: "receipt" })).toBe(true);
  });
});

describe("Google Maps response", () => {
  it("parses distance and adds both directions", () => {
    expect(parseRouteMeters({ routes: [{ distanceMeters: 23450 }] })).toBe(23450);
    expect(parseRouteMeters({})).toBeNull();
    expect(parseRouteMeters({ routes: [{ distanceMeters: "x" }] })).toBeNull();
    expect(returnKm(23450, 24100)).toBe(47.6);
  });
});

import { parseRouteTolls } from "./maps";
describe("parseRouteTolls", () => {
  it("tolls present", () => expect(parseRouteTolls({ routes: [{ distanceMeters: 25400, travelAdvisory: { tollInfo: { estimatedPrice: [{ currencyCode: "MYR", units: "4" }] } } }] })).toEqual({ km: 25.4, hasTolls: true }));
  it("tolls present without price", () => expect(parseRouteTolls({ routes: [{ distanceMeters: 1000, travelAdvisory: { tollInfo: {} } }] })?.hasTolls).toBe(true));
  it("no tolls", () => expect(parseRouteTolls({ routes: [{ distanceMeters: 8000 }] })).toEqual({ km: 8, hasTolls: false }));
  it("no route", () => expect(parseRouteTolls({})).toBeNull());
});
