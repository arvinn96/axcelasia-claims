import { beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { PDFDocument, PDFRawStream, StandardFonts, decodePDFRawStream } from "pdf-lib";
import ExcelJS from "exceljs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";
import type { DB } from "@/db";
import { seedIfEmpty } from "@/db/seed";
import { buildExpensePack, buildExpensePackDetailed } from "./pack";
import { projectSummary } from "./summary";
import { projectWorkbook } from "./project-xlsx";

process.env.CLAIMS_TODAY = "2026-12-10";

let db: DB;
let finance: schema.User;
let lineIds: number[] = [];
let entryId = 0;
const files = new Map<string, Buffer>();

/** Text drawn on each page (standard fonts write hex strings). */
async function pageTexts(buf: Buffer): Promise<string[]> {
  const doc = await PDFDocument.load(buf);
  return doc.getPages().map((p) => {
    const contents = p.node.Contents();
    const refs = contents && "asArray" in contents ? (contents as unknown as { asArray(): unknown[] }).asArray() : [contents];
    let out = "";
    for (const r of refs) {
      const stream = doc.context.lookup(r as never);
      if (stream instanceof PDFRawStream) {
        const text = Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1");
        for (const m of text.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) out += Buffer.from(m[1], "hex").toString("latin1") + "\n";
      }
    }
    return out;
  });
}

beforeAll(async () => {
  const client = new PGlite();
  const d = drizzle(client, { schema });
  await migrate(d, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  db = d as unknown as DB;
  await seedIfEmpty(db);
  finance = (await db.select().from(schema.users).where(eq(schema.users.id, 2)))[0];
  const cat = async (code: string) => (await db.select().from(schema.expenseCategories).where(eq(schema.expenseCategories.code, code)))[0];
  const car = await cat("MILEAGE_CAR");
  const park = await cat("PARKING_TOLL");
  const others = await cat("OTHERS");

  // Small real files
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const t of ["Toll statement page one", "Toll statement page two"]) pdf.addPage([400, 300]).drawText(t, { x: 30, y: 150, size: 18, font });
  files.set("t/statement.pdf", Buffer.from(await pdf.save()));
  const raw = { create: { width: 300, height: 500, channels: 3 as const, background: "#dde8ee" } };
  files.set("t/receipt.png", await sharp(raw).png().toBuffer());
  files.set("t/photo.jpg", await sharp({ create: { width: 800, height: 500, channels: 3, background: "#ccaa88" } }).jpeg().toBuffer());
  files.set("t/photo.webp", await sharp(raw).webp().toBuffer());

  const [claim] = await db.insert(schema.claims).values({ claimNo: "PK-1", claimantId: 6, jobCodeId: 2, status: "approved", decidedAt: new Date(), decidedById: 5 }).returning();
  const mk = async (values: Partial<typeof schema.claimLines.$inferInsert> & { categoryId: number; amountApproved: number; expenseDate: string }) =>
    (await db.insert(schema.claimLines).values({ claimId: claim.id, lineStatus: "approved", billingStatus: "ready", chargeable: true, ...values }).returning())[0];
  const l1 = await mk({ categoryId: car.id, expenseDate: "2026-11-03", quantity: 30, unitRate: 0.8, amountApproved: 24, description: "Office to client site and back" });
  const l2 = await mk({ categoryId: park.id, expenseDate: "2026-11-04", amountApproved: 15.2, description: "Toll" });
  const l3 = await mk({ categoryId: park.id, expenseDate: "2026-11-05", amountApproved: 20, description: "Parking" });
  const l4 = await mk({ categoryId: others.id, expenseDate: "2026-11-06", amountApproved: 50, description: "Courier, no receipt" });
  const l5 = await mk({ categoryId: park.id, expenseDate: "2026-11-07", amountApproved: 9.9, description: "Parking with lost file" });
  const l6 = await mk({ categoryId: park.id, expenseDate: "2026-11-08", amountApproved: 12, description: "WEBP photo" });
  lineIds = [l1, l2, l3, l4, l5, l6].map((l) => l.id);
  const att = (line: number, fileName: string, filePath: string) =>
    db.insert(schema.attachments).values({ claimId: claim.id, claimLineId: line, uploaderId: 6, fileName, filePath, sha256: "x".repeat(64), status: "linked" });
  await att(l1.id, "receipt.png", "t/receipt.png");
  await att(l2.id, "statement.pdf", "t/statement.pdf");
  await att(l3.id, "photo.jpg", "t/photo.jpg");
  await att(l5.id, "gone.pdf", "t/does-not-exist.pdf");
  await att(l6.id, "photo.webp", "t/photo.webp");
  const [entry] = await db.insert(schema.billingEntries).values({ jobCodeId: 2, invoiceNo: "INV/2026/009", invoiceDate: "2026-12-08", proposedAmount: 140, amountBilled: 140, recordedById: 2 }).returning();
  entryId = entry.id;
  for (const l of [l1, l2, l3]) await db.insert(schema.billingAllocations).values({ billingEntryId: entry.id, claimLineId: l.id, amount: 10 });
}, 60000);

const readFile = async (rel: string) => {
  const b = files.get(rel);
  if (!b) throw new Error("ENOENT");
  return b;
};

describe("expense pack", () => {
  it("builds a client pack with cover, summary, schedule and every supporting page", async () => {
    const res = await buildExpensePackDetailed(db, { jobCodeId: 2, lineIds, version: "client", preparedBy: finance, readFile });
    expect(res.lineCount).toBe(6);
    expect(res.documentCount).toBe(5);
    const doc = await PDFDocument.load(res.pdf);
    const texts = await pageTexts(res.pdf);
    // cover + summary + schedule + png + 2 pdf pages + jpg + placeholder + webp + items without documents
    expect(doc.getPageCount()).toBe(10);
    const all = texts.join("\n");
    expect(all).toContain("Expense recovery pack");
    expect(texts[0]).toContain("Prepared at");
    expect(texts[0]).toMatch(/\d{2}:\d{2} MYT/);
    expect(all).toContain("ABC Berhad");
    expect(all).toContain("Supporting for item 2");
    expect(all).toContain("Items without supporting documents");
    expect(all).toContain("Page 10 of 10");
    expect(all).toContain("Mileage claim (car) billed at RM 0.90/km");
    expect(all).toContain("RM 27.00"); // 30 km x 0.90, not the staff cost
  });

  it("hides the staff rate and margin from the client but shows them internally", async () => {
    const client = (await pageTexts(await buildExpensePack(db, { jobCodeId: 2, lineIds, version: "client", preparedBy: finance, readFile }))).join("\n");
    const internal = (await pageTexts(await buildExpensePack(db, { jobCodeId: 2, lineIds, version: "internal", preparedBy: finance, readFile }))).join("\n");
    expect(client).not.toContain("0.80");
    expect(client).not.toContain("Margin");
    expect(client).not.toContain("INTERNAL");
    expect(internal).toContain("0.80");
    expect(internal).toContain("Margin");
    expect(internal).toContain("INTERNAL COPY");
  });

  it("uses the allocated lines of a billing record and shows its invoice", async () => {
    const res = await buildExpensePackDetailed(db, { jobCodeId: 2, billingEntryId: entryId, version: "client", preparedBy: finance, readFile });
    expect(res.lineCount).toBe(3);
    const all = (await pageTexts(res.pdf)).join("\n");
    expect(all).toContain("INV/2026/009");
    expect(all).toContain("RM 140.00");
  });

  it("puts a placeholder in the pack when a file is missing instead of failing", async () => {
    const texts = await pageTexts(await buildExpensePack(db, { jobCodeId: 2, lineIds, version: "client", preparedBy: finance, readFile }));
    const page = texts.find((t) => t.includes("This document could not be included"));
    expect(page).toBeTruthy();
    expect(page).toContain("gone.pdf");
    // an unreadable image does not stop the pack either
    files.set("t/receipt.png", Buffer.from("not an image at all"));
    const again = await pageTexts(await buildExpensePack(db, { jobCodeId: 2, lineIds, version: "client", preparedBy: finance, readFile }));
    expect(again.filter((t) => t.includes("could not be included")).length).toBe(2);
  });
});

it("exports the workbook generation, approval and billing times while retaining expense and invoice dates", async () => {
  const summary = await projectSummary(db, 2);
  expect(summary).not.toBeNull();
  const book = new ExcelJS.Workbook();
  const data = await projectWorkbook(db, finance, summary!);
  await book.xlsx.load(Uint8Array.from(data).buffer);

  const summarySheet = book.getWorksheet("Summary")!;
  const generated = summarySheet.getRows(1, summarySheet.rowCount)?.find((row) => row.getCell(1).value === "Generated at (MYT)");
  expect(generated?.getCell(2).value).toMatch(/T\d{2}:\d{2}:\d{2}\+08:00$/);
  const lines = book.getWorksheet("Lines")!;
  expect(lines.getCell("A2").value).toBe("2026-11-03");
  expect(lines.getCell("J1").value).toBe("Approved at (MYT)");
  expect(lines.getCell("J2").value).toMatch(/T\d{2}:\d{2}:\d{2}\+08:00$/);
  const invoices = book.getWorksheet("Billing records")!;
  expect(invoices.getCell("B2").value).toBe("2026-12-08");
  expect(invoices.getCell("H2").value).toMatch(/T\d{2}:\d{2}:\d{2}\+08:00$/);
});
