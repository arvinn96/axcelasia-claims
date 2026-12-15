import { beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";
import type { DB } from "@/db";
import { seedIfEmpty } from "@/db/seed";
import { addOneDocument, addTollStatement, autoFieldsFor } from "./add-document";
import type { ReceiptFacts } from "./receipt-reading";

/** Uploading straight onto a claim: what the AI read becomes lines by itself. */
describe("documents uploaded onto a claim", () => {
  let db: DB;
  let ben: schema.User;
  let claimId: number;
  const facts = (f: Partial<ReceiptFacts>): ReceiptFacts => ({ source: "gemini", supplier: null, date: null, total: null, currency: "MYR", tax: null, confidence: 0.9, ...f });
  const upload = async (extracted: ReceiptFacts) => {
    const [a] = await db
      .insert(schema.attachments)
      .values({ uploaderId: ben.id, claimId, fileName: "doc.jpg", filePath: "inbox/doc.jpg", mime: "image/jpeg", size: 10, sha256: Math.random().toString(36), status: "unsorted", extracted })
      .returning();
    return a;
  };

  beforeAll(async () => {
    process.env.CLAIMS_TODAY = "2026-12-10";
    const d = drizzle(new PGlite(), { schema });
    await migrate(d, { migrationsFolder: path.join(process.cwd(), "drizzle") });
    db = d as unknown as DB;
    await seedIfEmpty(db);
    [ben] = await db.select().from(schema.users).where(eq(schema.users.id, 7));
    const [c] = await db.insert(schema.claims).values({ claimNo: "CLM-TEST-1", claimantId: ben.id, jobCodeId: 1, title: "Upload test", status: "draft" }).returning();
    claimId = c.id;
  }, 60000);

  it("turns a readable receipt into a line with the AI's category, date and amount", async () => {
    const f = facts({ documentType: "receipt", categoryCode: "PUBLIC_TRANSPORT", supplier: "Grab", date: "2026-12-03", total: 23.5, description: "Grab to client office" });
    const auto = await autoFieldsFor(db, f, { jobCodeId: 1 });
    expect(auto.ok).toBe(true);
    if (!auto.ok) return;
    expect(auto.summary).toContain("Public transportation");
    const att = await upload(f);
    const fields: Record<string, string> = { ...auto.fields, target: `claim:${claimId}` };
    const res = await addOneDocument(db, ben, (k) => fields[k] ?? "", att.id);
    expect(res).toEqual({ ok: true, claimId });
    const lines = await db.select().from(schema.claimLines).where(eq(schema.claimLines.claimId, claimId));
    expect(lines).toHaveLength(1);
    expect(lines[0].amountRequested).toBe(23.5);
    expect(lines[0].expenseDate).toBe("2026-12-03");
    const [linked] = await db.select().from(schema.attachments).where(eq(schema.attachments.id, att.id));
    expect(linked.status).toBe("linked");
    expect(linked.claimLineId).toBe(lines[0].id);
  });

  it("says what is missing instead of guessing", async () => {
    expect(await autoFieldsFor(db, facts({ documentType: "receipt", date: "2026-12-03", total: 10 }), { jobCodeId: 1 })).toMatchObject({ ok: false, reason: expect.stringContaining("category") });
    expect(await autoFieldsFor(db, facts({ categoryCode: "OTHERS", total: 10 }), { jobCodeId: 1 })).toMatchObject({ ok: false, reason: expect.stringContaining("date") });
    expect(await autoFieldsFor(db, facts({ categoryCode: "OTHERS", date: "2026-12-03" }), { jobCodeId: 1 })).toMatchObject({ ok: false, reason: expect.stringContaining("amount") });
    expect(await autoFieldsFor(db, facts({ categoryCode: "AIRFARE", date: "2026-12-03", total: 300, currency: "USD" }), { jobCodeId: 1 })).toMatchObject({ ok: false, reason: expect.stringContaining("USD") });
    expect(await autoFieldsFor(db, facts({ categoryCode: "MEDICAL", date: "2026-12-03", total: 80 }), { jobCodeId: 1 })).toMatchObject({ ok: false, reason: expect.stringContaining("staff-benefit") });
    expect(await autoFieldsFor(db, facts({ documentType: "not_an_expense" }), { jobCodeId: 1 })).toMatchObject({ ok: false });
  });

  it("turns a toll statement into one line per charge, skipping charges already claimed", async () => {
    const statement = facts({
      documentType: "toll_statement",
      entries: [
        { date: "2026-12-01", amount: 6.8, description: "PLUS Sungai Buloh", kind: "toll" },
        { date: "2026-12-02", amount: 9.5, description: "Parking Menara ABC", kind: "parking" },
      ],
    } as Partial<ReceiptFacts>);
    const first = await addTollStatement(db, ben, await upload(statement), claimId);
    expect(first).toMatchObject({ ok: true, added: 2 });
    const [toll] = await db.select().from(schema.expenseCategories).where(eq(schema.expenseCategories.isToll, true));
    const tollLines = await db.select().from(schema.claimLines).where(and(eq(schema.claimLines.claimId, claimId), eq(schema.claimLines.categoryId, toll.id)));
    expect(tollLines.map((l) => l.amountRequested).sort()).toEqual([6.8, 9.5]);
    // the same statement again adds nothing
    const again = await addTollStatement(db, ben, await upload(statement), claimId);
    expect(again).toMatchObject({ ok: false, reason: expect.stringContaining("already claimed") });
  });
});
