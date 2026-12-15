/** Minimal CSV helpers. Output is UTF-8 with a byte-order mark so Excel opens it correctly. */
export function csvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  // Spreadsheet formula injection: text that would be read as a formula gets a leading quote.
  // Real numbers (including negative amounts) are left alone.
  const isNumber = typeof v === "number" || /^-?\d+(\.\d+)?$/.test(s);
  if (!isNumber && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: Array<Array<string | number | null | undefined>>): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export const BOM = "﻿";

export function csvResponse(filename: string, body: string): Response {
  return new Response(BOM + body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]/g, "_")}"`,
    },
  });
}
