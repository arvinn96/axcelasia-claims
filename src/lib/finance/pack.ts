import fs from "node:fs/promises";
import path from "node:path";
import { and, asc, eq, inArray } from "drizzle-orm";
import { PDFDocument, StandardFonts, degrees, rgb, type PDFEmbeddedPage, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import type { DB } from "@/db";
import { attachments, billingAllocations, billingEntries, claimLines, clients, jobCodes, streams, users, type User } from "@/db/schema";
import { fmtDate } from "@/lib/dates";
import { fmtTimestamp } from "@/lib/timestamps";
import { num, rm, round2, sum } from "@/lib/money";
import { getOrganisation } from "@/lib/organisation";
import { approvedLinesForJob, clientRate, computeBillable, itemisedLineBillable, marginOnExpenses } from "./billing";

/**
 * Client PDF pack: cover, summary, schedule of expenses and every supporting document, in order.
 * The "client" version never shows staff rates, staff costs or margin; the "internal" version shows both.
 */

export type PackVersion = "client" | "internal";

export type PackOptions = {
  jobCodeId: number;
  /** Lines allocated to this billing record (the default when coming from a billing record). */
  billingEntryId?: number;
  /** Explicit lines (approved lines of the job only). */
  lineIds?: number[];
  version: PackVersion;
  preparedBy: User;
  /** Mark the pack as a preview of lines that have not been invoiced yet. */
  preview?: boolean;
  /** How stored files are read (default: the app's storage). Tests pass their own. */
  readFile?: (relPath: string) => Promise<Buffer>;
};

export type PackResult = { pdf: Buffer; lineCount: number; documentCount: number; jobCode: string; invoiceNo: string | null; invoiceDate: string | null };

// ------------------------------------------------------------------------------------ geometry
const A4: [number, number] = [595.28, 841.89];
const MARGIN = 42;
const TOP = 48;
const BOTTOM = 52;
const BRAND = rgb(0x0b / 255, 0x55 / 255, 0x66 / 255);
const BRAND_LIGHT = rgb(0xee / 255, 0xf6 / 255, 0xf8 / 255);
const INK = rgb(0.12, 0.16, 0.2);
const MUTED = rgb(0.4, 0.45, 0.5);
const RULE = rgb(0.82, 0.85, 0.88);
const RED = rgb(0.7, 0.15, 0.15);

type Fonts = { reg: PDFFont; bold: PDFFont };

/** Keep only characters the standard Helvetica encoding can draw. */
function clean(s: string, font: PDFFont): string {
  const ok = new Set(font.getCharacterSet());
  const map: Record<string, string> = { "‘": "'", "’": "'", "“": '"', "”": '"', "—": "-", "−": "-", "…": "...", " ": " ", "→": "->", "​": "" };
  let out = "";
  for (const ch of s.replace(/[\r\n\t]+/g, " ")) {
    const cp = ch.codePointAt(0)!;
    if (map[ch] !== undefined) out += map[ch];
    else if (ok.has(cp)) out += ch;
    else out += "?";
  }
  return out;
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    const words = clean(para, font).split(" ").filter((w) => w.length);
    if (!words.length) {
      lines.push("");
      continue;
    }
    let cur = "";
    for (let w of words) {
      // Break a word that is wider than the line.
      while (font.widthOfTextAtSize(w, size) > width) {
        let n = w.length - 1;
        while (n > 1 && font.widthOfTextAtSize(w.slice(0, n), size) > width) n--;
        if (cur) {
          lines.push(cur);
          cur = "";
        }
        lines.push(w.slice(0, n));
        w = w.slice(n);
      }
      const tryLine = cur ? `${cur} ${w}` : w;
      if (font.widthOfTextAtSize(tryLine, size) <= width) cur = tryLine;
      else {
        lines.push(cur);
        cur = w;
      }
    }
    if (cur) lines.push(cur);
  }
  return lines.length ? lines : [""];
}

function truncate(text: string, font: PDFFont, size: number, width: number): string {
  const t = clean(text, font);
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  let n = t.length;
  while (n > 1 && font.widthOfTextAtSize(t.slice(0, n) + "...", size) > width) n--;
  return t.slice(0, n) + "...";
}

// ------------------------------------------------------------------------------------- flowing pages
type Col = { title: string; w: number; right?: boolean };

class Flow {
  page!: PDFPage;
  y = 0;
  constructor(
    readonly pdf: PDFDocument,
    readonly f: Fonts,
  ) {
    this.newPage();
  }
  newPage() {
    this.page = this.pdf.addPage(A4);
    this.y = A4[1] - TOP;
  }
  ensure(h: number) {
    if (this.y - h < BOTTOM) this.newPage();
  }
  text(s: string, x: number, size: number, opts: { bold?: boolean; color?: ReturnType<typeof rgb> } = {}) {
    const font = opts.bold ? this.f.bold : this.f.reg;
    this.page.drawText(clean(s, font), { x, y: this.y, size, font, color: opts.color ?? INK });
  }
  /** A wrapped paragraph; moves the cursor down. */
  para(s: string, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; width?: number; x?: number; gap?: number } = {}) {
    const size = opts.size ?? 10;
    const font = opts.bold ? this.f.bold : this.f.reg;
    const lead = size * 1.4;
    const lines = wrap(s, font, size, opts.width ?? A4[0] - 2 * MARGIN);
    for (const line of lines) {
      this.ensure(lead);
      this.y -= size;
      this.page.drawText(line, { x: opts.x ?? MARGIN, y: this.y, size, font, color: opts.color ?? INK });
      this.y -= lead - size;
    }
    this.y -= opts.gap ?? 4;
  }
  heading(s: string, size = 16) {
    this.ensure(size + 30);
    this.y -= size;
    this.page.drawText(clean(s, this.f.bold), { x: MARGIN, y: this.y, size, font: this.f.bold, color: BRAND });
    this.y -= 8;
    this.page.drawLine({ start: { x: MARGIN, y: this.y }, end: { x: A4[0] - MARGIN, y: this.y }, thickness: 1.2, color: BRAND });
    this.y -= 12;
  }
  subheading(s: string) {
    this.ensure(40);
    this.y -= 6;
    this.para(s, { size: 11, bold: true, color: BRAND, gap: 3 });
  }

  /** Table with a repeated header row, wrapped cells, optional totals row. */
  table(cols: Col[], rows: string[][], opts: { total?: string[]; size?: number; emptyText?: string } = {}) {
    const size = opts.size ?? 8.5;
    const lead = size * 1.35;
    const padX = 4;
    const padY = 3.5;
    const width = cols.reduce((a, c) => a + c.w, 0);
    const drawHeader = () => {
      const lines = cols.map((c) => wrap(c.title, this.f.bold, size, c.w - 2 * padX));
      const h = Math.max(...lines.map((l) => l.length)) * lead + 2 * padY;
      this.page.drawRectangle({ x: MARGIN, y: this.y - h, width, height: h, color: BRAND });
      let x = MARGIN;
      cols.forEach((c, i) => {
        lines[i].forEach((ln, k) => {
          const tw = this.f.bold.widthOfTextAtSize(ln, size);
          this.page.drawText(ln, { x: c.right ? x + c.w - padX - tw : x + padX, y: this.y - padY - size - k * lead + 1, size, font: this.f.bold, color: rgb(1, 1, 1) });
        });
        x += c.w;
      });
      this.y -= h;
    };
    const rowHeight = (cells: string[], bold: boolean) => Math.max(...cells.map((t, i) => wrap(t, bold ? this.f.bold : this.f.reg, size, cols[i].w - 2 * padX).length)) * lead + 2 * padY;
    const drawRow = (cells: string[], idx: number, bold = false) => {
      const font = bold ? this.f.bold : this.f.reg;
      const h = rowHeight(cells, bold);
      if (this.y - h < BOTTOM) {
        this.newPage();
        drawHeader();
      }
      if (bold) this.page.drawRectangle({ x: MARGIN, y: this.y - h, width, height: h, color: BRAND_LIGHT });
      else if (idx % 2 === 1) this.page.drawRectangle({ x: MARGIN, y: this.y - h, width, height: h, color: rgb(0.972, 0.98, 0.985) });
      let x = MARGIN;
      cols.forEach((c, i) => {
        wrap(cells[i] ?? "", font, size, c.w - 2 * padX).forEach((ln, k) => {
          const tw = font.widthOfTextAtSize(ln, size);
          this.page.drawText(ln, { x: c.right ? x + c.w - padX - tw : x + padX, y: this.y - padY - size - k * lead + 1, size, font, color: INK });
        });
        x += c.w;
      });
      this.page.drawLine({ start: { x: MARGIN, y: this.y - h }, end: { x: MARGIN + width, y: this.y - h }, thickness: bold ? 1 : 0.4, color: bold ? BRAND : RULE });
      this.y -= h;
    };
    const firstH = rows.length ? rowHeight(rows[0], false) : 20;
    this.ensure(30 + firstH);
    drawHeader();
    if (!rows.length) {
      this.y -= 14;
      this.text(opts.emptyText ?? "None.", MARGIN + padX, size + 1, { color: MUTED });
      this.y -= 8;
    }
    rows.forEach((r, i) => drawRow(r, i));
    if (opts.total) drawRow(opts.total, 0, true);
    this.y -= 12;
  }
}

// ----------------------------------------------------------------------------------------- data
type PackLine = {
  no: number;
  id: number;
  claimNo: string;
  date: string;
  staff: string;
  category: string;
  description: string;
  quantityText: string;
  staffRate: number | null;
  cost: number;
  billed: number;
};

type Doc = { id: number; lineId: number; fileName: string; filePath: string };

const isJpeg = (b: Buffer) => b[0] === 0xff && b[1] === 0xd8;
const isPng = (b: Buffer) => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
const isPdf = (b: Buffer) => b.subarray(0, 5).toString("latin1") === "%PDF-";

async function defaultRead(rel: string): Promise<Buffer> {
  const { readStored } = await import("@/lib/storage");
  return readStored(rel);
}

async function toJpeg(buf: Buffer, maxPx: number): Promise<{ data: Buffer; width: number; height: number }> {
  const sharp = (await import("sharp")).default;
  const r = await sharp(buf, { failOn: "none" })
    .rotate()
    .resize({ width: maxPx, height: maxPx, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 85 })
    .toBuffer({ resolveWithObject: true });
  return { data: r.data, width: r.info.width, height: r.info.height };
}

async function embedLogo(pdf: PDFDocument, org: { logoPath: string | null }, read: (p: string) => Promise<Buffer>): Promise<PDFImage | null> {
  const tryEmbed = async (buf: Buffer): Promise<PDFImage | null> => {
    try {
      if (isJpeg(buf)) return await pdf.embedJpg(buf);
      if (isPng(buf)) return await pdf.embedPng(buf);
    } catch {
      /* fall through to conversion */
    }
    try {
      const sharp = (await import("sharp")).default;
      return await pdf.embedPng(await sharp(buf, { failOn: "none" }).png().toBuffer());
    } catch {
      return null;
    }
  };
  if (org.logoPath) {
    try {
      const img = await tryEmbed(await read(org.logoPath));
      if (img) return img;
    } catch {
      /* use the default logo */
    }
  }
  try {
    return await tryEmbed(await fs.readFile(path.join(process.cwd(), "public", "branding", "default-logo.jpg")));
  } catch {
    return null;
  }
}

async function loadScope(db: DB, opts: PackOptions) {
  const [row] = await db
    .select({ job: jobCodes, client: clients.name, stream: streams.name })
    .from(jobCodes)
    .innerJoin(streams, eq(streams.id, jobCodes.streamId))
    .innerJoin(clients, eq(clients.id, streams.clientId))
    .where(eq(jobCodes.id, opts.jobCodeId));
  if (!row) throw new Error("Job code not found");
  const all = await approvedLinesForJob(db, row.job);
  let entry: typeof billingEntries.$inferSelect | null = null;
  let wanted: BillableLinePick[];
  if (opts.lineIds?.length) {
    const set = new Set(opts.lineIds);
    wanted = all.filter((l) => set.has(l.id));
  } else if (opts.billingEntryId) {
    const [e] = await db.select().from(billingEntries).where(and(eq(billingEntries.id, opts.billingEntryId), eq(billingEntries.jobCodeId, opts.jobCodeId)));
    if (!e) throw new Error("Billing record not found for this job code");
    entry = e;
    const alloc = await db.select().from(billingAllocations).where(eq(billingAllocations.billingEntryId, e.id));
    const set = new Set(alloc.map((a) => a.claimLineId));
    wanted = all.filter((l) => set.has(l.id));
  } else {
    wanted = all.filter((l) => l.chargeable);
  }
  if (opts.billingEntryId && !entry) {
    const [e] = await db.select().from(billingEntries).where(and(eq(billingEntries.id, opts.billingEntryId), eq(billingEntries.jobCodeId, opts.jobCodeId)));
    entry = e ?? null;
  }
  wanted = wanted.filter((l) => l.chargeable);
  return { row, entry, lines: wanted };
}
type BillableLinePick = Awaited<ReturnType<typeof approvedLinesForJob>>[number];

// ----------------------------------------------------------------------------------------- build
export async function buildExpensePack(db: DB, opts: PackOptions): Promise<Buffer> {
  return (await buildExpensePackDetailed(db, opts)).pdf;
}

export async function buildExpensePackDetailed(db: DB, opts: PackOptions): Promise<PackResult> {
  const read = opts.readFile ?? defaultRead;
  const internal = opts.version === "internal";
  const { row, entry, lines: picked } = await loadScope(db, opts);
  const { job } = row;
  const org = await getOrganisation(db);
  const names = new Map((await db.select().from(users)).map((u) => [u.id, u.name]));
  const billable = await computeBillable(db, job.id);

  // Per-line amounts: what the client is billed for each line, and the cost.
  const staffRates = new Map<number, number | null>();
  if (picked.length) {
    for (const r of await db.select({ id: claimLines.id, unitRate: claimLines.unitRate }).from(claimLines).where(inArray(claimLines.id, picked.map((l) => l.id)))) staffRates.set(r.id, r.unitRate);
  }
  const rateUse = new Map<number, { name: string; unit: string; rate: number | null; markup: number }>();
  const lines: PackLine[] = [];
  for (const l of picked) {
    const cr = await clientRate(db, job, l.categoryId, l.expenseDate);
    const billed = itemisedLineBillable({ amount: l.amountApproved, quantity: l.quantity, unit: l.unit, unitRate: staffRates.get(l.id) ?? null, clientRate: cr?.rate ?? null, markupPercent: cr?.markupPercent ?? 0 });
    if (!rateUse.has(l.categoryId)) rateUse.set(l.categoryId, { name: l.categoryName, unit: l.unit, rate: cr?.rate ?? null, markup: cr?.markupPercent ?? 0 });
    lines.push({
      no: lines.length + 1,
      id: l.id,
      claimNo: l.claimNo,
      date: l.expenseDate,
      staff: names.get(l.claimantId) ?? "Unknown",
      category: l.categoryName,
      description: l.description ?? "",
      quantityText: l.quantity !== null && l.unit === "km" ? `${num(l.quantity, 1)} km` : l.quantity !== null && l.unit === "days" ? `${num(l.quantity, 1)} day${l.quantity === 1 ? "" : "s"}` : "",
      staffRate: staffRates.get(l.id) ?? null,
      cost: l.amountApproved,
      billed,
    });
  }
  const totalCost = sum(lines.map((l) => l.cost));
  const totalBilled = sum(lines.map((l) => l.billed));

  const docRows = lines.length ? await db.select().from(attachments).where(inArray(attachments.claimLineId, lines.map((l) => l.id))).orderBy(asc(attachments.id)) : [];
  const docsByLine = new Map<number, Doc[]>();
  for (const d of docRows) if (d.claimLineId) docsByLine.set(d.claimLineId, [...(docsByLine.get(d.claimLineId) ?? []), { id: d.id, lineId: d.claimLineId, fileName: d.fileName, filePath: d.filePath }]);

  const pdf = await PDFDocument.create();
  const f: Fonts = { reg: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold) };
  const company = org.companyName;
  const preparedAt = new Date();
  pdf.setTitle(`Expense recovery pack - ${job.code}`);
  pdf.setAuthor(company);
  pdf.setCreator(company);
  pdf.setProducer("Axcelasia Claims");

  // ------------------------------------------------------------------ cover
  {
    const page = pdf.addPage(A4);
    const [W, H] = A4;
    page.drawRectangle({ x: 0, y: H - 10, width: W, height: 10, color: BRAND });
    let y = H - 60;
    const logo = await embedLogo(pdf, org, read);
    if (logo) {
      const s = Math.min(190 / logo.width, 70 / logo.height);
      page.drawImage(logo, { x: MARGIN + 8, y: y - logo.height * s, width: logo.width * s, height: logo.height * s });
      y -= logo.height * s;
    }
    y -= 22;
    page.drawText(clean(company, f.bold), { x: MARGIN + 8, y, size: 14, font: f.bold, color: INK });
    // Title block
    y = H - 330;
    page.drawText("Expense recovery pack", { x: MARGIN + 8, y, size: 32, font: f.bold, color: BRAND });
    y -= 26;
    for (const ln of wrap(`${job.code}  |  ${job.name}`, f.reg, 14, W - 2 * MARGIN - 16)) {
      page.drawText(ln, { x: MARGIN + 8, y, size: 14, font: f.reg, color: INK });
      y -= 19;
    }
    y -= 6;
    if (internal) {
      page.drawRectangle({ x: MARGIN + 8, y: y - 6, width: 250, height: 22, color: rgb(0.99, 0.93, 0.93), borderColor: RED, borderWidth: 1 });
      page.drawText("INTERNAL COPY - NOT FOR THE CLIENT", { x: MARGIN + 16, y: y + 1, size: 10, font: f.bold, color: RED });
      y -= 16;
    } else if (opts.preview) {
      page.drawText("Preview: these items have not been invoiced yet", { x: MARGIN + 8, y, size: 10, font: f.bold, color: MUTED });
    }
    y -= 36;
    page.drawLine({ start: { x: MARGIN + 8, y: y + 14 }, end: { x: W - MARGIN - 8, y: y + 14 }, thickness: 0.8, color: RULE });
    const docCount = lines.reduce((a, l) => a + (docsByLine.get(l.id)?.length ?? 0), 0);
    const kv: Array<[string, string]> = [
      ["Client", row.client],
      ["Job code", `${job.code}  ${job.name}`],
      ["Project period", `${fmtDate(job.startDate)} to ${fmtDate(job.endDate)}`],
    ];
    if (entry) kv.push(["Invoice number", entry.invoiceNo], ["Invoice date", fmtDate(entry.invoiceDate)]);
    kv.push(["Items in this pack", `${lines.length} expense item${lines.length === 1 ? "" : "s"}, ${docCount} supporting document${docCount === 1 ? "" : "s"}`], ["Prepared by", opts.preparedBy.name], ["Prepared at", fmtTimestamp(preparedAt)]);
    for (const [k, v] of kv) {
      const vl = wrap(v, f.bold, 11, 340);
      page.drawText(k, { x: MARGIN + 8, y, size: 9.5, font: f.reg, color: MUTED });
      vl.forEach((ln, i) => page.drawText(ln, { x: MARGIN + 150, y: y - i * 15, size: 11, font: f.bold, color: INK }));
      y -= Math.max(1, vl.length) * 15 + 9;
    }
  }

  // ------------------------------------------------------------------ summary
  const flow = new Flow(pdf, f);
  flow.heading("Summary");
  flow.subheading("How these expenses are billed");
  const basisText = (() => {
    switch (job.billingBasis) {
      case "percent_fee": {
        const pct = billable.percent ?? job.billingPercent ?? 0;
        return `${pct}% of engagement fee ${rm(job.engagementFee)} = ${rm(billable.billable)}, expenses below are supporting detail.`;
      }
      case "fixed":
        return `A fixed amount of ${rm(job.fixedBillingAmount)} for expenses; the expenses below are supporting detail.`;
      case "not_billable":
        return "Expenses on this job are not billed to the client; they are listed for information.";
      default: {
        const used = [...rateUse.values()];
        const parts: string[] = [];
        let atCost = 0;
        for (const u of used) {
          if (u.rate !== null && (u.unit === "km" || u.unit === "days")) parts.push(`${u.name} billed at ${rm(u.rate)}/${u.unit === "km" ? "km" : "day"}`);
          else if (u.markup > 0) parts.push(`${u.name} at cost plus ${u.markup}%`);
          else atCost++;
        }
        if (atCost) parts.push(parts.length ? "other expenses at cost" : "all expenses at cost");
        return parts.length ? parts.join("; ") + "." : "Expenses at cost.";
      }
    }
  })();
  flow.para(basisText, { size: 10.5, gap: 6 });
  if (job.billingBasis === "percent_fee" || job.billingBasis === "fixed") {
    const rateBits = [...rateUse.values()].filter((u) => u.rate !== null).map((u) => `${u.name} ${rm(u.rate)}/${u.unit === "km" ? "km" : "day"}`);
    flow.para(`The schedule shows each expense valued at ${rateBits.length ? rateBits.join(", ") + " and otherwise at actual cost" : "actual cost"}. The invoice itself is not calculated from these amounts.`, { size: 9, color: MUTED, gap: 8 });
  }

  // Invoice box
  {
    const h = internal && entry ? 74 : 52;
    flow.ensure(h + 14);
    const top = flow.y;
    flow.page.drawRectangle({ x: MARGIN, y: top - h, width: A4[0] - 2 * MARGIN, height: h, color: BRAND_LIGHT, borderColor: BRAND, borderWidth: 0.8 });
    const label = entry ? "Amount on this invoice" : job.billingBasis === "itemised" ? "Total of the items in this pack" : "Amount billable under this basis";
    const amount = entry ? entry.amountBilled : job.billingBasis === "itemised" ? totalBilled : billable.billable;
    flow.page.drawText(label, { x: MARGIN + 12, y: top - 20, size: 10, font: f.reg, color: MUTED });
    flow.page.drawText(rm(amount), { x: MARGIN + 12, y: top - 42, size: 20, font: f.bold, color: BRAND });
    if (entry) {
      const sub = `Invoice ${entry.invoiceNo} dated ${fmtDate(entry.invoiceDate)}`;
      const w = f.reg.widthOfTextAtSize(clean(sub, f.reg), 10);
      flow.page.drawText(clean(sub, f.reg), { x: A4[0] - MARGIN - 12 - w, y: top - 22, size: 10, font: f.reg, color: INK });
      if (internal) {
        const txt = `Proposed ${rm(entry.proposedAmount)}  |  Not recoverable ${rm(entry.notRecoverableAmount)}${entry.differenceReason ? `  |  ${entry.differenceReason}` : ""}`;
        flow.page.drawText(truncate(txt, f.reg, 9, A4[0] - 2 * MARGIN - 24), { x: MARGIN + 12, y: top - 64, size: 9, font: f.reg, color: MUTED });
      }
    }
    flow.y = top - h - 14;
  }

  // Totals
  const group = (key: (l: PackLine) => string) => {
    const m = new Map<string, { count: number; cost: number; billed: number }>();
    for (const l of lines) {
      const g = m.get(key(l)) ?? { count: 0, cost: 0, billed: 0 };
      m.set(key(l), { count: g.count + 1, cost: round2(g.cost + l.cost), billed: round2(g.billed + l.billed) });
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  };
  const totalsTable = (title: string, first: string, groups: ReturnType<typeof group>) => {
    flow.subheading(title);
    const cols: Col[] = internal
      ? [{ title: first, w: 171 }, { title: "Items", w: 45, right: true }, { title: "Cost", w: 95, right: true }, { title: "Billed to client", w: 100, right: true }, { title: "Margin", w: 100, right: true }]
      : [{ title: first, w: 313 }, { title: "Items", w: 80, right: true }, { title: "Amount", w: 118, right: true }];
    const mk = (n: string, g: { count: number; cost: number; billed: number }) => (internal ? [n, String(g.count), rm(g.cost), rm(g.billed), rm(marginOnExpenses(g.billed, g.cost))] : [n, String(g.count), rm(g.billed)]);
    flow.table(cols, groups.map(([n, g]) => mk(n, g)), { total: mk("Total", { count: lines.length, cost: totalCost, billed: totalBilled }), size: 9, emptyText: "No items." });
  };
  totalsTable("Totals by category", "Category", group((l) => l.category));
  totalsTable("Totals by staff member", "Staff member", group((l) => l.staff));
  if (internal) {
    flow.para(`Margin = billed to client less cost: ${rm(marginOnExpenses(totalBilled, totalCost))} on the items in this pack. Internal use only.`, { size: 9, color: MUTED });
  }

  // ------------------------------------------------------------------ schedule
  flow.newPage();
  flow.heading("Schedule of expenses");
  const schedCols: Col[] = internal
    ? [{ title: "No.", w: 24 }, { title: "Date", w: 54 }, { title: "Staff", w: 62 }, { title: "Category", w: 68 }, { title: "Description / route", w: 115 }, { title: "Qty", w: 56, right: true }, { title: "Cost", w: 66, right: true }, { title: "Billed", w: 66, right: true }]
    : [{ title: "No.", w: 26 }, { title: "Date", w: 58 }, { title: "Staff", w: 76 }, { title: "Category", w: 82 }, { title: "Description / route", w: 150 }, { title: "Qty", w: 52, right: true }, { title: "Amount", w: 67, right: true }];
  const schedRows = lines.map((l) => {
    const qty = l.quantityText || "-";
    const base = [String(l.no), fmtDate(l.date), l.staff, l.category, l.description || "-"];
    return internal ? [...base, l.quantityText && l.staffRate ? `${qty}\n@ staff ${num(l.staffRate)}` : qty, rm(l.cost), rm(l.billed)] : [...base, qty, rm(l.billed)];
  });
  const schedTotal = internal ? ["", "", "", "", `Total (${lines.length} items)`, "", rm(totalCost), rm(totalBilled)] : ["", "", "", "", `Total (${lines.length} items)`, "", rm(totalBilled)];
  flow.table(schedCols, schedRows, { total: schedTotal, size: 8.5, emptyText: entry ? "No expense items are linked to this invoice." : "No expense items." });

  // ------------------------------------------------------------------ supporting documents
  const withoutDocs: PackLine[] = [];
  let docsAdded = 0;
  for (const l of lines) {
    const docs = docsByLine.get(l.id) ?? [];
    if (!docs.length) {
      withoutDocs.push(l);
      continue;
    }
    for (const d of docs) {
      docsAdded++;
      const amountText = internal ? `cost ${rm(l.cost)}, billed ${rm(l.billed)}` : rm(l.billed);
      const strip = (pageNote: string) => `Supporting for item ${l.no} · ${fmtDate(l.date)} · ${l.category} · ${amountText} · ${d.fileName}${pageNote}`;
      await addSupportingDocument(pdf, f, d, strip, read, company, internal);
    }
  }
  if (withoutDocs.length) {
    const fl = new Flow(pdf, f);
    fl.heading("Items without supporting documents");
    fl.para("No document is attached in the claims system to the items below. They are included in the schedule of expenses above.", { size: 10, gap: 8 });
    fl.table(
      [{ title: "No.", w: 28 }, { title: "Date", w: 62 }, { title: "Staff", w: 90 }, { title: "Category", w: 95 }, { title: "Description / route", w: 164 }, { title: "Amount", w: 72, right: true }],
      withoutDocs.map((l) => [String(l.no), fmtDate(l.date), l.staff, l.category, l.description || "-", rm(l.billed)]),
      { total: ["", "", "", "", `Total (${withoutDocs.length} items)`, rm(sum(withoutDocs.map((l) => l.billed)))], size: 8.5 },
    );
  }

  // ------------------------------------------------------------------ footer on every page
  const pages = pdf.getPages();
  const footerLeft = `${company}  |  ${job.code} expense recovery pack${entry ? `  |  Invoice ${entry.invoiceNo}` : ""}${internal ? "  |  INTERNAL" : ""}`;
  pages.forEach((p, i) => {
    const { width } = p.getSize();
    p.drawLine({ start: { x: MARGIN, y: 34 }, end: { x: width - MARGIN, y: 34 }, thickness: 0.4, color: RULE });
    const right = `Page ${i + 1} of ${pages.length}`;
    const rw = f.reg.widthOfTextAtSize(right, 8);
    p.drawText(truncate(footerLeft, f.reg, 8, width - 2 * MARGIN - rw - 16), { x: MARGIN, y: 22, size: 8, font: f.reg, color: MUTED });
    p.drawText(right, { x: width - MARGIN - rw, y: 22, size: 8, font: f.reg, color: MUTED });
  });

  const bytes = await pdf.save();
  return { pdf: Buffer.from(bytes), lineCount: lines.length, documentCount: docsAdded, jobCode: job.code, invoiceNo: entry?.invoiceNo ?? null, invoiceDate: entry?.invoiceDate ?? null };
}

// ------------------------------------------------------------------------------ supporting pages
function newSupportPage(pdf: PDFDocument, f: Fonts, text: string, landscape: boolean) {
  const size: [number, number] = landscape ? [A4[1], A4[0]] : A4;
  const page = pdf.addPage(size);
  const [W, H] = size;
  const lines = wrap(text, f.bold, 8.5, W - 2 * MARGIN - 8);
  const shown = lines.slice(0, 2);
  if (lines.length > 2) shown[1] = truncate(shown[1] + " " + lines.slice(2).join(" "), f.bold, 8.5, W - 2 * MARGIN - 8);
  const STRIP_H = 10 + shown.length * 12;
  page.drawRectangle({ x: MARGIN - 6, y: H - 26 - STRIP_H, width: W - 2 * MARGIN + 12, height: STRIP_H, color: BRAND_LIGHT, borderColor: BRAND, borderWidth: 0.6 });
  shown.forEach((ln, i) => page.drawText(ln, { x: MARGIN, y: H - 26 - 15 - i * 12, size: 8.5, font: f.bold, color: BRAND }));
  // content box below the strip and above the footer
  const box = { x: MARGIN, y: 46, w: W - 2 * MARGIN, h: H - 26 - STRIP_H - 10 - 46 };
  return { page, box, W, H };
}

async function addSupportingDocument(pdf: PDFDocument, f: Fonts, d: Doc, strip: (pageNote: string) => string, read: (p: string) => Promise<Buffer>, company: string, internal: boolean) {
  const placeholder = (reason: string) => {
    const { page, W, H } = newSupportPage(pdf, f, strip(""), false);
    let y = H - 220;
    page.drawText("This document could not be included", { x: MARGIN, y, size: 18, font: f.bold, color: RED });
    y -= 30;
    const body = [`File: ${d.fileName}`, reason, internal ? `Stored file: ${d.filePath}` : `Please ask ${company} for a copy of the original document.`];
    for (const para of body) for (const ln of wrap(para, f.reg, 11, W - 2 * MARGIN)) {
      page.drawText(ln, { x: MARGIN, y, size: 11, font: f.reg, color: INK });
      y -= 16;
    }
  };
  let buf: Buffer;
  try {
    buf = await read(d.filePath);
  } catch {
    placeholder("The file could not be found in storage.");
    return;
  }
  if (!buf.length) return placeholder("The file is empty.");

  if (isPdf(buf)) {
    let embedded: PDFEmbeddedPage[];
    let rotations: number[];
    try {
      const src = await PDFDocument.load(buf);
      const srcPages = src.getPages();
      if (!srcPages.length) throw new Error("no pages");
      rotations = srcPages.map((p) => ((p.getRotation().angle % 360) + 360) % 360);
      embedded = await pdf.embedPages(srcPages);
    } catch {
      return placeholder("The PDF is damaged, password protected or in a format that cannot be read.");
    }
    embedded.forEach((ep, i) => {
      const rot = rotations[i];
      const swap = rot === 90 || rot === 270;
      const dw = swap ? ep.height : ep.width;
      const dh = swap ? ep.width : ep.height;
      const { page, box: b } = newSupportPage(pdf, f, strip(embedded.length > 1 ? ` · page ${i + 1} of ${embedded.length}` : ""), dw > dh * 1.05);
      const s = Math.min(b.w / dw, b.h / dh, 1.6);
      const w = dw * s;
      const h = dh * s;
      const bx = b.x + (b.w - w) / 2;
      const by = b.y + b.h - h;
      const sw = ep.width * s;
      const sh = ep.height * s;
      const base = { xScale: s, yScale: s };
      if (rot === 90) page.drawPage(ep, { ...base, x: bx, y: by + sw, rotate: degrees(-90) });
      else if (rot === 180) page.drawPage(ep, { ...base, x: bx + sw, y: by + sh, rotate: degrees(180) });
      else if (rot === 270) page.drawPage(ep, { ...base, x: bx + sh, y: by, rotate: degrees(90) });
      else page.drawPage(ep, { ...base, x: bx, y: by });
      page.drawRectangle({ x: bx, y: by, width: w, height: h, borderColor: RULE, borderWidth: 0.5 });
    });
    return;
  }

  try {
    const img = await toJpeg(buf, 2200);
    const image = await pdf.embedJpg(img.data);
    const { page, box: b } = newSupportPage(pdf, f, strip(""), img.width > img.height * 1.05);
    const s = Math.min(b.w / img.width, b.h / img.height, 1);
    const w = img.width * s;
    const h = img.height * s;
    const x = b.x + (b.w - w) / 2;
    const y = b.y + b.h - h;
    page.drawImage(image, { x, y, width: w, height: h });
    page.drawRectangle({ x, y, width: w, height: h, borderColor: RULE, borderWidth: 0.5 });
  } catch {
    placeholder("The file is not a PDF or an image format that can be read here (for example some HEIC photos).");
  }
}
