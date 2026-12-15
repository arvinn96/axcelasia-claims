import ExcelJS from "exceljs";
import { eq, inArray } from "drizzle-orm";
import type { DB } from "@/db";
import { billingAllocations, claimLines, glAccounts, type User } from "@/db/schema";
import { round2 } from "@/lib/money";
import { reportTimestamp } from "@/lib/timestamps";
import { BASIS_LABEL } from "./billing";
import { displayFor } from "./common";
import type { projectSummary } from "./summary";

const MONEY = "#,##0.00";

type Summary = NonNullable<Awaited<ReturnType<typeof projectSummary>>>;

function table(ws: ExcelJS.Worksheet, cols: Array<{ header: string; width: number; money?: boolean }>, rows: Array<Array<string | number | null>>) {
  ws.columns = cols.map((c) => ({ header: c.header, width: c.width, style: c.money ? { numFmt: MONEY, alignment: { horizontal: "right" as const } } : {} }));
  for (const r of rows) ws.addRow(r);
  const head = ws.getRow(1);
  head.font = { bold: true };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  // The money format must also apply to the header-free data cells (column style only covers new rows reliably).
  cols.forEach((c, i) => {
    if (!c.money) return;
    ws.getColumn(i + 1).numFmt = MONEY;
    head.getCell(i + 1).alignment = { horizontal: "right" };
  });
}

/** The project summary as a real Excel workbook. Names respect confidential code names for this user. */
export async function projectWorkbook(db: DB, user: User, s: Summary): Promise<Buffer> {
  const { job, b } = s;
  const shown = await displayFor(db, user, job, s.client, s.stream);
  const lineIds = b.lines.map((l) => l.id);
  const glCode = new Map<number, string>();
  const billedOn = new Map<number, number>();
  if (lineIds.length) {
    const glMap = new Map((await db.select().from(glAccounts)).map((g) => [g.id, g.code]));
    for (const l of await db.select({ id: claimLines.id, gl: claimLines.glAccountId }).from(claimLines).where(inArray(claimLines.id, lineIds))) if (l.gl) glCode.set(l.id, glMap.get(l.gl) ?? "");
    for (const a of await db.select().from(billingAllocations).where(inArray(billingAllocations.claimLineId, lineIds))) billedOn.set(a.claimLineId, round2((billedOn.get(a.claimLineId) ?? 0) + a.amount));
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = "Axcelasia Claims";
  wb.created = new Date();

  const sum = wb.addWorksheet("Summary");
  sum.columns = [{ width: 28 }, { width: 44 }];
  const facts: Array<[string, string | number | null, boolean?]> = [
    ["Job code", shown.code],
    ["Job name", shown.name],
    ["Client", shown.client],
    ["Stream", shown.stream || null],
    ["Billing basis", BASIS_LABEL[b.basis]],
    ["As of", s.asOf],
    ["Generated at (MYT)", reportTimestamp(wb.created)],
    ["Total claimed (approved cost)", b.cost, true],
    ["Billable", b.billable, true],
    ["Total billed", b.billed, true],
    ["Not recoverable", b.notRecoverable, true],
    ["Still to bill", b.stillToBill, true],
  ];
  for (const [k, v, money] of facts) {
    const r = sum.addRow([k, v]);
    r.getCell(1).font = { bold: true };
    if (money) r.getCell(2).numFmt = MONEY;
    r.getCell(2).alignment = { horizontal: money ? "right" : "left" };
  }
  const rec = sum.addRow(["Recovery %", s.recovery === null ? "n/a" : s.recovery / 100]);
  rec.getCell(1).font = { bold: true };
  if (s.recovery !== null) rec.getCell(2).numFmt = "0.0%";
  rec.getCell(2).alignment = { horizontal: "right" };
  sum.views = [{ state: "frozen", ySplit: 0 }];

  table(wb.addWorksheet("By category"), [{ header: "Category", width: 32 }, { header: "Cost (RM)", width: 16, money: true }, { header: "Billable (RM)", width: 16, money: true }], s.byCategory.map((c) => [c.name, c.cost, c.billable]));
  table(wb.addWorksheet("By staff"), [{ header: "Staff", width: 32 }, { header: "Cost (RM)", width: 16, money: true }], s.byStaff.map((c) => [c.name, c.cost]));
  table(
    wb.addWorksheet("Lines"),
    [
      { header: "Date", width: 12 },
      { header: "Claim no", width: 16 },
      { header: "Staff", width: 24 },
      { header: "Category", width: 22 },
      { header: "Description", width: 44 },
      { header: "GL code", width: 12 },
      { header: "Amount (RM)", width: 14, money: true },
      { header: "Billed amount (RM)", width: 18, money: true },
      { header: "Receipt", width: 10 },
      { header: "Approved at (MYT)", width: 28 },
    ],
    b.lines.map((l) => [l.expenseDate, l.claimNo, s.names.get(l.claimantId) ?? "", l.categoryName, l.description ?? "", glCode.get(l.id) ?? "", l.amountApproved, billedOn.get(l.id) ?? 0, (s.receipts.get(l.id) ?? []).length ? "Yes" : "No", reportTimestamp(l.claimDecidedAt)]),
  );
  table(
    wb.addWorksheet("Billing records"),
    [
      { header: "Invoice", width: 18 },
      { header: "Invoice date", width: 14 },
      { header: "Proposed (RM)", width: 16, money: true },
      { header: "Billed (RM)", width: 16, money: true },
      { header: "Not recoverable (RM)", width: 20, money: true },
      { header: "Reason", width: 28 },
      { header: "Notes", width: 40 },
      { header: "Recorded at (MYT)", width: 28 },
    ],
    s.entries.map((e) => [e.invoiceNo, e.invoiceDate, e.proposedAmount, e.amountBilled, e.notRecoverableAmount, e.differenceReason ?? "", e.notes ?? "", reportTimestamp(e.createdAt)]),
  );
  return Buffer.from(await wb.xlsx.writeBuffer());
}
