import { redirect } from "next/navigation";
import { z } from "zod";
import { isRealDate } from "@/lib/finance/common";

/** Helpers shared by all admin server actions. */

export const optStr = z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null), z.string().nullable());
export const reqStr = (label: string) => z.string({ error: `${label} is required` }).trim().min(1, `${label} is required`);
export const optNum = z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number({ error: "Enter a valid number" }).finite().nullable());
export const optInt = z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number({ error: "Enter a whole number" }).int().nullable());
export const reqInt = (label: string) =>
  z.preprocess((v) => (v === "" || v == null ? NaN : Number(v)), z.number({ error: `${label} is required` }).int(`${label} must be a whole number`));
export const reqNum = (label: string) =>
  z.preprocess((v) => (v === "" || v == null ? NaN : Number(v)), z.number({ error: `${label} must be a number` }).finite());
export const reqDate = (label: string) => z.string({ error: `${label} is required` }).refine(isRealDate, `${label} must be a valid date`);
export const optDate = z.preprocess(
  (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null),
  z.string().refine(isRealDate, "Enter a valid date").nullable(),
);
export const checkbox = z.preprocess((v) => v === "on" || v === "true", z.boolean());
export const optId = z.preprocess((v) => (v === "" || v == null || v === "0" ? null : Number(v)), z.number().int().nullable());

/** Add ?key=message to a path (keeps existing query string). */
export function withMsg(path: string, key: "error" | "ok", msg: string) {
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}${key}=${encodeURIComponent(msg)}`;
}

export function fail(back: string, msg: string): never {
  redirect(withMsg(back, "error", msg));
}

export function done(path: string, msg: string): never {
  redirect(withMsg(path, "ok", msg));
}

/** Validate form data; on failure go back to `back` with a plain message. */
export function parseForm<S extends z.ZodTypeAny>(schema: S, fd: FormData, back: string): z.infer<S> {
  const obj: Record<string, unknown> = {};
  for (const [k, v] of fd.entries()) if (typeof v === "string") obj[k] = v;
  const r = schema.safeParse(obj);
  if (!r.success) fail(back, r.error.issues.map((i) => i.message).join("; "));
  return r.data;
}

/** Only keep fields that changed (for audit before/after). */
export function diff<T extends Record<string, unknown>>(before: T, after: Partial<T>) {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const k of Object.keys(after)) {
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) {
      b[k] = before[k];
      a[k] = after[k];
    }
  }
  return { before: b, after: a, changed: Object.keys(a).length > 0 };
}

export const RULE_TYPE_LABEL: Record<string, string> = {
  rate_per_unit: "Rate per km / per day",
  cap_per_transaction: "Cap per transaction",
  cap_per_day: "Cap per day",
  cap_per_month: "Cap per month",
  cap_per_year: "Cap per year",
  receipt_threshold: "Receipt needed above",
  not_claimable: "Not claimable",
};

export const BASIS_LABEL: Record<string, string> = {
  percent_fee: "Percent of engagement fee",
  itemised: "Itemised at client rates",
  fixed: "Fixed amount",
  not_billable: "Not billable",
};

export const ROLE_LABEL: Record<string, string> = { member: "Member", approver: "Approver", lead: "Engagement lead & approver" };
