import { sum } from "@/lib/money";
import type { Basis } from "./billing";

/** Itemised invoices price the included expenses. Fixed and percentage invoices use the project balance. */
export function invoiceProposal(basis: Basis, projectBalance: number, selectedLines: readonly { billable: number }[]): number {
  return basis === "itemised" ? sum(selectedLines.map((line) => line.billable)) : projectBalance;
}
