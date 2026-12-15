import { round2 } from "@/lib/money";

export type DupLine = {
  id: number;
  expenseDate: string;
  categoryId: number;
  subtypeId?: number | null;
  amountMyr: number;
  quantity: number | null;
  clientSiteId: number | null;
};

const key = (l: DupLine) => [l.expenseDate, l.categoryId, l.subtypeId ?? "", round2(l.amountMyr), l.quantity ?? "", l.clientSiteId ?? ""].join("|");

/** Ids of lines that have a twin (same date, category, amount, quantity and site) in the same list. */
export function sameClaimDuplicates(lines: DupLine[]): Set<number> {
  const groups = new Map<string, number[]>();
  for (const l of lines) groups.set(key(l), [...(groups.get(key(l)) ?? []), l.id]);
  const out = new Set<number>();
  for (const ids of groups.values()) if (ids.length > 1) ids.forEach((i) => out.add(i));
  return out;
}
