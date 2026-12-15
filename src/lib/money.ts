/** Round to 2 decimal places (sen), avoiding floating point drift. */
export function round2(n: number): number {
  // toPrecision(15) removes binary noise first (e.g. 14.355 stored as 14.35499999…), then round half away from zero.
  const scaled = Number((n * 100).toPrecision(15));
  return (Math.sign(scaled) * Math.round(Math.abs(scaled))) / 100;
}

export function sum(values: Array<number | null | undefined>): number {
  return round2(values.reduce<number>((a, v) => a + (v ?? 0), 0));
}

/** "RM 1,234.50" */
export function rm(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "–";
  return "RM " + n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function num(n: number | null | undefined, dp = 2): string {
  if (n === null || n === undefined) return "–";
  return n.toLocaleString("en-MY", { minimumFractionDigits: dp, maximumFractionDigits: dp });
}
