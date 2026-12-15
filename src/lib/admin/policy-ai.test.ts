import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildRulesPrompt, extractDocxText, proposeRules, validateProposedRules, type GeminiPart, type RulesContext } from "./policy-ai";

const ctx: RulesContext = {
  grades: ["Consultant", "Manager"],
  categories: [
    { id: 1, code: "MEALS", name: "Meals", unit: "amount", subtypes: [] },
    { id: 2, code: "MILEAGE", name: "Mileage", unit: "km", subtypes: [] },
    { id: 3, code: "ACCOM", name: "Accommodation", unit: "amount", subtypes: [{ id: 10, name: "Zone A" }, { id: 11, name: "Zone B" }] },
  ],
};
const wrap = (obj: unknown) => ({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: typeof obj === "string" ? obj : JSON.stringify(obj) }] } }] });

// A recorded answer shaped like Gemini's reply for a typical policy.
const recorded = wrap({
  rules: [
    { categoryCode: "MEALS", subtypeName: null, grade: null, ruleType: "cap_per_day", amount: 80, clauseRef: "4.1", sourceText: "Meals are reimbursed up to RM80 per day." },
    { categoryCode: "ACCOM", subtypeName: "zone a", grade: "manager", ruleType: "cap_per_transaction", amount: "RM 350", clauseRef: "5.2", sourceText: "Managers: RM350 per night in Zone A." },
    { categoryCode: "MILEAGE", subtypeName: null, grade: null, ruleType: "rate_per_unit", amount: 0.8, clauseRef: null, sourceText: "Private car mileage is RM0.80 per km." },
    { categoryCode: "MEALS", ruleType: "not_claimable", amount: 12, sourceText: "Alcohol cannot be claimed." },
    { categoryCode: "CRYPTO", ruleType: "cap_per_day", amount: 5, sourceText: "x" },
    { categoryCode: "MEALS", ruleType: "cap_per_week", amount: 5, sourceText: "x" },
    { categoryCode: "MEALS", ruleType: "cap_per_day", amount: -5, sourceText: "x" },
    { categoryCode: "MEALS", ruleType: "cap_per_day", amount: "lots", sourceText: "x" },
    { categoryCode: "ACCOM", subtypeName: "Zone Z", ruleType: "cap_per_day", amount: 5, sourceText: "x" },
    { categoryCode: "MEALS", ruleType: "cap_per_day", amount: 5 },
  ],
});

describe("proposeRules", () => {
  it("keeps valid rules and skips unknown categories, types, bad amounts and missing wording", async () => {
    let sent: GeminiPart[] = [];
    const r = await proposeRules(Buffer.from("%PDF-1.4 fake"), "policy.pdf", ctx, async (parts) => { sent = parts; return recorded; });
    expect(r.rules).toHaveLength(4);
    expect(r.skipped).toBe(6);
    expect(r.rules[0]).toMatchObject({ categoryId: 1, subtypeId: null, grade: null, ruleType: "cap_per_day", amount: 80, clauseRef: "4.1", sourceText: "Meals are reimbursed up to RM80 per day." });
    expect(r.rules[1]).toMatchObject({ categoryId: 3, subtypeId: 10, grade: "Manager", ruleType: "cap_per_transaction", amount: 350 });
    expect(r.rules[3]).toMatchObject({ ruleType: "not_claimable", amount: null });
    expect(sent[0]).toMatchObject({ inline_data: { mime_type: "application/pdf" } });
    expect((sent[1] as { text: string }).text).toContain("MEALS");
  });

  it("accepts fenced JSON and rejects nonsense", async () => {
    const fenced = wrap("```json\n" + JSON.stringify({ rules: [] }) + "\n```");
    expect((await proposeRules(Buffer.from("x"), "p.pdf", ctx, async () => fenced)).rules).toEqual([]);
    await expect(proposeRules(Buffer.from("x"), "p.pdf", ctx, async () => wrap("not json"))).rejects.toThrow(/could not be understood/);
    await expect(proposeRules(Buffer.from("x"), "p.pdf", ctx, async () => wrap({ answer: 1 }))).rejects.toThrow(/list of rules/);
  });

  it("refuses unreadable file types", async () => {
    await expect(proposeRules(Buffer.from("x"), "p.doc", ctx, async () => recorded)).rejects.toThrow(/\.docx or PDF/);
    await expect(proposeRules(Buffer.from("x"), "p.txt", ctx, async () => recorded)).rejects.toThrow(/PDF and Word/);
  });
});

describe("validateProposedRules", () => {
  it("rejects infinite amounts", () => {
    const r = validateProposedRules({ rules: [{ categoryCode: "MEALS", ruleType: "cap_per_day", amount: 1e99, sourceText: "x" }] }, ctx);
    expect(r.rules).toHaveLength(0);
  });
});

function tinyZip(name: string, content: string): Buffer {
  const data = deflateRawSync(Buffer.from(content));
  const nameB = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt16LE(nameB.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(data.length, 20); central.writeUInt16LE(nameB.length, 28); central.writeUInt32LE(0, 42);
  const cdOffset = local.length + nameB.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + nameB.length, 12); end.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([local, nameB, data, central, nameB, end]);
}

describe("extractDocxText", () => {
  const xml = '<w:document><w:body><w:p><w:r><w:t>4.1 Meals up to RM80 &amp; no alcohol</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Zone A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>RM350</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>';
  it("reads word/document.xml from the zip", () => {
    const text = extractDocxText(tinyZip("word/document.xml", xml));
    expect(text).toContain("4.1 Meals up to RM80 & no alcohol");
    expect(text).toContain("Zone A");
    expect(text).toContain("RM350");
  });
  it("sends DOCX as extracted text", async () => {
    let sent: GeminiPart[] = [];
    await proposeRules(tinyZip("word/document.xml", xml), "policy.docx", ctx, async (p) => { sent = p; return wrap({ rules: [] }); });
    expect(sent).toHaveLength(1);
    expect((sent[0] as { text: string }).text).toContain("no alcohol");
  });
  it("fails clearly on a non-zip", () => {
    expect(() => extractDocxText(Buffer.from("hello"))).toThrow(/could not be opened/);
  });
});

describe("buildRulesPrompt", () => {
  it("lists categories, zones, grades and rule types", () => {
    const p = buildRulesPrompt(ctx);
    expect(p).toContain('"Zone A"');
    expect(p).toContain('"Manager"');
    expect(p).toContain("not_claimable");
  });
});
