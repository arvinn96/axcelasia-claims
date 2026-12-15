import { round2 } from "@/lib/money";

/** Gross is the entered billing amount before a write-off. Reports store the net. */
export function netInvoiceAmount(gross: number, writeOff: number): number | null {
  if (!Number.isFinite(gross) || !Number.isFinite(writeOff) || gross < 0 || writeOff < 0) return null;
  const net = round2(round2(gross) - round2(writeOff));
  return net < 0 ? null : net;
}
