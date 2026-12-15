import { rm } from "@/lib/money";
import type { SettingKey } from "@/lib/settings";

/** How each firm setting is shown on Admin → Settings: short name, plain explanation, unit. Display only. */
type Unit = "days" | "working_days" | "percent" | "rm" | "km" | "rm_per_km" | "gl";

export const SETTING_INFO: Record<SettingKey, { name: string; help: string; unit: Unit }> = {
  second_signoff_threshold: {
    name: "Second sign-off threshold",
    help: "Claims above this amount also need the engagement lead to approve.",
    unit: "rm",
  },
  approver_reminder_days: {
    name: "Approver reminder",
    help: "Remind an approver when a claim has waited this many working days.",
    unit: "working_days",
  },
  close_reminder_days: {
    name: "Job code closing reminder",
    help: "Remind the team this many days before a job code stops taking claims.",
    unit: "days",
  },
  default_buffer_days: {
    name: "Buffer after project end",
    help: "Days after the end date that claims can still be submitted. New job codes start with this.",
    unit: "days",
  },
  mileage_tolerance_percent: {
    name: "Mileage tolerance (percent)",
    help: "Claimed distance within this % of the site distance is treated as fine.",
    unit: "percent",
  },
  mileage_tolerance_km: {
    name: "Mileage tolerance (distance)",
    help: "Claimed distance within this many km of the site distance is treated as fine.",
    unit: "km",
  },
  mileage_red_percent: {
    name: "Mileage problem above",
    help: "Claimed distance more than this % over the site distance is flagged as a problem.",
    unit: "percent",
  },
  daily_km_limit: {
    name: "Daily distance flag",
    help: "More kilometres than this in one day is flagged for the approver to look at.",
    unit: "km",
  },
  toll_per_km_limit: {
    name: "Tolls and parking flag",
    help: "Tolls and parking above this amount per km driven that day are flagged.",
    unit: "rm_per_km",
  },
  round_amount_from: {
    name: "Round amounts flag",
    help: "Round amounts (steps of RM 50) from this value are flagged on receipt categories.",
    unit: "rm",
  },
  disbursement_percent: {
    name: "Disbursement percentage",
    help: "Share of the engagement fee billable as expenses when billing is a percent of the fee.",
    unit: "percent",
  },
  cost_warning_percent: {
    name: "Cost warning",
    help: "Warn the engagement lead when costs reach this % of what can be billed.",
    unit: "percent",
  },
  payable_gl_code: {
    name: "Staff claims payable account",
    help: "GL account credited with the batch total in the journal export.",
    unit: "gl",
  },
  upload_retention_days: {
    name: "Unused upload retention",
    help: "Uploads never attached to a claim are deleted after this many days.",
    unit: "days",
  },
};

export const SETTING_GROUPS: Array<{ title: string; description: string; keys: SettingKey[] }> = [
  {
    title: "Approvals and reminders",
    description: "Who signs off and when people are reminded.",
    keys: ["second_signoff_threshold", "approver_reminder_days", "close_reminder_days", "default_buffer_days"],
  },
  {
    title: "Mileage and claim checks",
    description: "When a claim line is flagged for the approver.",
    keys: ["mileage_tolerance_percent", "mileage_tolerance_km", "mileage_red_percent", "daily_km_limit", "toll_per_km_limit", "round_amount_from"],
  },
  {
    title: "Billing",
    description: "How expenses are billed to clients under the percent-of-fee basis.",
    keys: ["disbursement_percent", "cost_warning_percent"],
  },
  {
    title: "Data and GL",
    description: "Journal export and housekeeping.",
    keys: ["payable_gl_code", "upload_retention_days"],
  },
];

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-MY")} ${n === 1 ? one : many}`;

/** A setting value with its unit, e.g. "RM 2,000.00", "3 working days", "10%", "GL 2150". */
export function fmtSettingValue(key: SettingKey, v: number): string {
  switch (SETTING_INFO[key].unit) {
    case "rm":
      return rm(v);
    case "rm_per_km":
      return `${rm(v)} per km`;
    case "percent":
      return `${v.toLocaleString("en-MY", { maximumFractionDigits: 2 })}%`;
    case "km":
      return `${v.toLocaleString("en-MY", { maximumFractionDigits: 1 })} km`;
    case "days":
      return plural(v, "day", "days");
    case "working_days":
      return plural(v, "working day", "working days");
    case "gl":
      return `GL ${v}`;
  }
}

/** Unit word shown next to a value input. */
export function settingUnitLabel(key: SettingKey): string {
  return { rm: "RM", rm_per_km: "RM per km", percent: "%", km: "km", days: "days", working_days: "working days", gl: "account" }[SETTING_INFO[key].unit];
}

/** Plain label for an audit-log or setting scope code (job_code → Job code, measure_distance → Measure distance). */
export function humanize(code: string): string {
  const s = code.replace(/[_.-]+/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : code;
}

const ENTITY_LABEL: Record<string, string> = {
  gl_account: "GL account",
  job_code: "Job code",
  job_code_member: "Team member",
  client_site: "Client site",
  billing_rate_card: "Client billing rate",
  policy_version: "Policy version",
  policy_rule: "Policy rule",
  category_subtype: "Category sub-type",
  claim_line: "Claim line",
  export_batch: "GL export",
  expense_pack: "PDF pack",
  project_summary: "Project summary",
  daily_jobs: "Daily jobs",
  organisation: "Company profile",
  user: "Person",
};
/** Plain name for an audit-log entity code (gl_account → GL account). */
export function entityLabel(code: string): string {
  return ENTITY_LABEL[code] ?? humanize(code);
}
