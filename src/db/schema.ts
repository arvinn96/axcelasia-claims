/**
 * Database schema for the Axcelasia claims system.
 *
 * Conventions
 * - Money: numeric(14,2) read as JS number (mode "number"). Always round with round2() from @/lib/money.
 * - Rates: numeric(12,4) as number.
 * - Dates (calendar days): date columns in "YYYY-MM-DD" string mode.
 * - Timestamps: timestamp with time zone, JS Date.
 * - Core tables are shared with future modules; claims tables belong to the claims module.
 */
import {
  pgTable,
  serial,
  integer,
  text,
  varchar,
  boolean,
  numeric,
  date,
  timestamp,
  jsonb,
  pgEnum,
  uniqueIndex,
  index,
  doublePrecision,
} from "drizzle-orm/pg-core";

const money = (name: string) => numeric(name, { precision: 14, scale: 2, mode: "number" });
const rate = (name: string) => numeric(name, { precision: 12, scale: 4, mode: "number" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const day = (name: string) => date(name, { mode: "string" });

// ---------------------------------------------------------------- enums
export const jobRoleEnum = pgEnum("job_role", ["member", "approver", "lead"]);
export const jobStatusEnum = pgEnum("job_status", ["draft", "active"]);
export const billingBasisEnum = pgEnum("billing_basis", ["percent_fee", "itemised", "fixed", "not_billable"]);
export const categoryKindEnum = pgEnum("category_kind", ["project", "benefit"]);
export const unitEnum = pgEnum("unit", ["amount", "km", "days"]);
export const policyStatusEnum = pgEnum("policy_status", ["draft", "published"]);
export const ruleTypeEnum = pgEnum("rule_type", [
  "rate_per_unit", // amount per km / per day
  "cap_per_transaction",
  "cap_per_day",
  "cap_per_month",
  "cap_per_year",
  "receipt_threshold", // receipt required above this amount
  "not_claimable",
]);
export const claimStatusEnum = pgEnum("claim_status", [
  "draft",
  "submitted",
  "with_approver",
  "returned",
  "rejected",
  "approved",
  "processed",
]);
export const lineStatusEnum = pgEnum("line_status", ["pending", "approved", "rejected"]);
export const billingStatusEnum = pgEnum("billing_status", ["na", "ready", "billed", "not_recoverable"]);
export const checkResultEnum = pgEnum("check_result", ["green", "amber", "red"]);
export const attachmentStatusEnum = pgEnum("attachment_status", ["unsorted", "linked", "set_aside"]);
export const advanceStatusEnum = pgEnum("advance_status", ["pending", "approved", "rejected", "paid", "settled"]);
export const settingLevelEnum = pgEnum("setting_level", ["firm", "client", "job"]);

// ================================================================= CORE
export const offices = pgTable("offices", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  address: text("address").notNull(),
  lat: doublePrecision("lat"),
  lng: doublePrecision("lng"),
  isDefault: boolean("is_default").notNull().default(false),
  createdAt: createdAt(),
});

export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    employeeNo: varchar("employee_no", { length: 32 }),
    email: text("email"), // optional: needed only for Microsoft sign-in and emails (many staff have none yet)
    name: text("name").notNull(),
    title: text("title"), // e.g. Director, Senior Manager, Consultant
    grade: varchar("grade", { length: 32 }), // used by grade-based policy rules
    isAdmin: boolean("is_admin").notNull().default(false),
    isFinance: boolean("is_finance").notNull().default(false),
    isPayroll: boolean("is_payroll").notNull().default(false),
    reportsToId: integer("reports_to_id"),
    baseOfficeId: integer("base_office_id"),
    homeAddress: text("home_address"), // used only for the toll route; never shown to approvers
    active: boolean("active").notNull().default(true),
    // Username + password sign-in (until Microsoft sign-in is switched on). See src/lib/login/.
    username: varchar("username", { length: 64 }), // always stored lowercase; unique
    passwordHash: text("password_hash"), // scrypt hash; null = still on the starting password (username + INITIAL_PASSWORD_SUFFIX)
    mustChangePassword: boolean("must_change_password").notNull().default(false), // set when signed in with the starting password or after an admin reset
    passwordChangedAt: timestamp("password_changed_at", { withTimezone: true }),
    sessionsValidAfter: timestamp("sessions_valid_after", { withTimezone: true }), // sessions issued before this are rejected (reset / password change)
    failedLogins: integer("failed_logins").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("users_email_uq").on(t.email), uniqueIndex("users_username_uq").on(t.username)],
);

export const clients = pgTable("clients", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 32 }).notNull(),
  name: text("name").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

export const streams = pgTable("streams", {
  id: serial("id").primaryKey(),
  clientId: integer("client_id").notNull(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

export const jobCodes = pgTable(
  "job_codes",
  {
    id: serial("id").primaryKey(),
    streamId: integer("stream_id").notNull(),
    code: varchar("code", { length: 40 }).notNull(),
    name: text("name").notNull(),
    startDate: day("start_date").notNull(),
    endDate: day("end_date").notNull(),
    bufferDays: integer("buffer_days").notNull().default(30),
    status: jobStatusEnum("status").notNull().default("draft"), // draft | active; open/buffer/closed derive from dates
    activatedOnce: boolean("activated_once").notNull().default(false),
    billable: boolean("billable").notNull().default(true),
    engagementFee: money("engagement_fee"),
    billingBasis: billingBasisEnum("billing_basis").notNull().default("percent_fee"),
    billingPercent: rate("billing_percent"), // null = firm default setting
    fixedBillingAmount: money("fixed_billing_amount"),
    confidential: boolean("confidential").notNull().default(false),
    codeName: text("code_name"), // shown instead of client name when confidential
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("job_codes_code_uq").on(t.code)],
);

export const clientSites = pgTable("client_sites", {
  id: serial("id").primaryKey(),
  jobCodeId: integer("job_code_id").notNull(),
  label: text("label").notNull(), // "Site 1: client HQ, Kuala Lumpur"
  address: text("address").notNull(),
  lat: doublePrecision("lat"),
  lng: doublePrecision("lng"),
  returnKmFromOffice: rate("return_km_from_office"), // measured office -> site -> office
  measuredBy: varchar("measured_by", { length: 16 }).notNull().default("manual"), // google | manual
  createdById: integer("created_by_id"),
  createdAt: createdAt(),
});

export const jobCodeMembers = pgTable(
  "job_code_members",
  {
    id: serial("id").primaryKey(),
    jobCodeId: integer("job_code_id").notNull(),
    userId: integer("user_id").notNull(),
    role: jobRoleEnum("role").notNull().default("member"),
    addedById: integer("added_by_id"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("job_members_uq").on(t.jobCodeId, t.userId)],
);

export const delegations = pgTable("delegations", {
  id: serial("id").primaryKey(),
  delegateId: integer("delegate_id").notNull(),
  onBehalfOfId: integer("on_behalf_of_id").notNull(),
  validFrom: day("valid_from").notNull(),
  validTo: day("valid_to"),
  createdAt: createdAt(),
});

/** Every configurable value. Lookup order: job -> client -> firm, latest effective_from <= date. */
export const settings = pgTable(
  "settings",
  {
    id: serial("id").primaryKey(),
    key: varchar("key", { length: 64 }).notNull(),
    value: jsonb("value").notNull(),
    level: settingLevelEnum("level").notNull().default("firm"),
    scopeId: integer("scope_id"), // client id or job code id
    effectiveFrom: day("effective_from").notNull(),
    changedById: integer("changed_by_id"),
    reason: text("reason"),
    createdAt: createdAt(),
  },
  (t) => [index("settings_key_idx").on(t.key)],
);

export const auditLog = pgTable("audit_log", {
  id: serial("id").primaryKey(),
  actorId: integer("actor_id"),
  entity: varchar("entity", { length: 48 }).notNull(),
  entityId: integer("entity_id"),
  action: varchar("action", { length: 48 }).notNull(),
  before: jsonb("before"),
  after: jsonb("after"),
  createdAt: createdAt(),
});

export const glAccounts = pgTable(
  "gl_accounts",
  {
    id: serial("id").primaryKey(),
    code: varchar("code", { length: 32 }).notNull(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("gl_code_uq").on(t.code)],
);

export const notifications = pgTable("notifications", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull(),
  message: text("message").notNull(),
  link: text("link"),
  readAt: timestamp("read_at", { withTimezone: true }),
  createdAt: createdAt(),
});

// =============================================================== CLAIMS
export const expenseCategories = pgTable("expense_categories", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 40 }).notNull(),
  name: text("name").notNull(),
  kind: categoryKindEnum("kind").notNull(), // project expense (job code) or staff benefit (line manager)
  unit: unitEnum("unit").notNull().default("amount"),
  needsReceipt: boolean("needs_receipt").notNull().default(true),
  isMileage: boolean("is_mileage").notNull().default(false),
  isToll: boolean("is_toll").notNull().default(false),
  glChargeableId: integer("gl_chargeable_id"),
  glNonChargeableId: integer("gl_non_chargeable_id"),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
});

/** e.g. subsistence zones. GL codes here override the category's when set. */
export const categorySubtypes = pgTable("category_subtypes", {
  id: serial("id").primaryKey(),
  categoryId: integer("category_id").notNull(),
  name: text("name").notNull(),
  glChargeableId: integer("gl_chargeable_id"),
  glNonChargeableId: integer("gl_non_chargeable_id"),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const policyVersions = pgTable("policy_versions", {
  id: serial("id").primaryKey(),
  versionNo: integer("version_no").notNull(),
  title: text("title").notNull(),
  effectiveFrom: day("effective_from").notNull(),
  status: policyStatusEnum("status").notNull().default("draft"),
  filePath: text("file_path"),
  fileName: text("file_name"),
  notes: text("notes"),
  publishedById: integer("published_by_id"),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const policyRules = pgTable("policy_rules", {
  id: serial("id").primaryKey(),
  policyVersionId: integer("policy_version_id").notNull(),
  categoryId: integer("category_id").notNull(),
  subtypeId: integer("subtype_id"), // null = whole category
  grade: varchar("grade", { length: 32 }), // null = all grades
  ruleType: ruleTypeEnum("rule_type").notNull(),
  amount: rate("amount"), // rate, cap or threshold
  clauseRef: text("clause_ref"),
  notes: text("notes"),
  proposed: boolean("proposed").notNull().default(false), // true = suggested by AI from the policy document, not yet reviewed
  sourceText: text("source_text"), // the policy wording the rule came from
  createdAt: createdAt(),
});

/** Client billing rates, separate from staff reimbursement rates. */
export const billingRateCards = pgTable("billing_rate_cards", {
  id: serial("id").primaryKey(),
  level: settingLevelEnum("level").notNull().default("firm"),
  scopeId: integer("scope_id"),
  categoryId: integer("category_id").notNull(),
  rate: rate("rate"), // per unit (e.g. RM 0.90/km); null = at actual cost
  markupPercent: rate("markup_percent").notNull().default(0),
  effectiveFrom: day("effective_from").notNull(),
  createdAt: createdAt(),
});

export const claims = pgTable(
  "claims",
  {
    id: serial("id").primaryKey(),
    claimNo: varchar("claim_no", { length: 32 }).notNull(),
    claimantId: integer("claimant_id").notNull(),
    preparedById: integer("prepared_by_id"), // delegate who prepared it, if any
    jobCodeId: integer("job_code_id"), // null for staff benefit claims
    title: text("title"),
    status: claimStatusEnum("status").notNull().default("draft"),
    totalRequested: money("total_requested").notNull().default(0),
    totalClaimable: money("total_claimable").notNull().default(0),
    totalApproved: money("total_approved"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decidedById: integer("decided_by_id"),
    processedAt: day("processed_at"),
    payrollRunId: integer("payroll_run_id").references(() => payrollRuns.id),
    paymentRef: text("payment_ref"),
    processedById: integer("processed_by_id"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("claims_no_uq").on(t.claimNo), index("claims_claimant_idx").on(t.claimantId)],
);

export const claimLines = pgTable(
  "claim_lines",
  {
    id: serial("id").primaryKey(),
    claimId: integer("claim_id").notNull(),
    expenseDate: day("expense_date").notNull(),
    categoryId: integer("category_id").notNull(),
    subtypeId: integer("subtype_id"),
    description: text("description"),
    quantity: rate("quantity"), // km or days, for unit-based categories
    unitRate: rate("unit_rate"), // staff rate applied
    currency: varchar("currency", { length: 3 }).notNull().default("MYR"),
    fxRate: rate("fx_rate").notNull().default(1),
    amountRequested: money("amount_requested").notNull().default(0), // in claim currency
    amountMyr: money("amount_myr").notNull().default(0), // requested, converted
    amountClaimable: money("amount_claimable").notNull().default(0), // after policy rules
    amountApproved: money("amount_approved"), // set by approver
    calcNote: text("calc_note"), // e.g. "Meal RM 85 capped to RM 60 under clause 4.2"
    chargeable: boolean("chargeable").notNull().default(true),
    policyVersionId: integer("policy_version_id"),
    glAccountId: integer("gl_account_id"),
    clientSiteId: integer("client_site_id"),
    siteVisitPlanId: integer("site_visit_plan_id"),
    approverRemark: text("approver_remark"),
    lineStatus: lineStatusEnum("line_status").notNull().default("pending"),
    billingStatus: billingStatusEnum("billing_status").notNull().default("na"),
    exportBatchId: integer("export_batch_id"),
    createdAt: createdAt(),
  },
  (t) => [index("lines_claim_idx").on(t.claimId)],
);

export const attachments = pgTable("attachments", {
  id: serial("id").primaryKey(),
  claimLineId: integer("claim_line_id"),
  claimId: integer("claim_id"),
  uploaderId: integer("uploader_id").notNull(),
  fileName: text("file_name").notNull(),
  filePath: text("file_path").notNull(), // relative to ./storage
  mime: text("mime"),
  size: integer("size"),
  sha256: varchar("sha256", { length: 64 }).notNull(),
  status: attachmentStatusEnum("status").notNull().default("unsorted"),
  extracted: jsonb("extracted"),
  createdAt: createdAt(),
});

export const checks = pgTable("checks", {
  id: serial("id").primaryKey(),
  claimId: integer("claim_id").notNull(),
  claimLineId: integer("claim_line_id"),
  checkType: varchar("check_type", { length: 40 }).notNull(), // receipt_match | policy | mileage | duplicate | limit | job_window ...
  result: checkResultEnum("result").notNull(),
  message: text("message").notNull(),
  clauseRef: text("clause_ref"),
  source: varchar("source", { length: 8 }).notNull().default("rule"), // rule | ai
  createdAt: createdAt(),
});

export const approvals = pgTable("approvals", {
  id: serial("id").primaryKey(),
  claimId: integer("claim_id").notNull(),
  claimLineId: integer("claim_line_id"),
  actorId: integer("actor_id").notNull(),
  action: varchar("action", { length: 24 }).notNull(), // submit | approve | return | reject | adjust | processed | unprocess
  comment: text("comment"),
  createdAt: createdAt(),
});

export const siteVisitPlans = pgTable("site_visit_plans", {
  id: serial("id").primaryKey(),
  claimantId: integer("claimant_id").notNull(),
  jobCodeId: integer("job_code_id").notNull(),
  startOfficeId: integer("start_office_id").notNull(),
  categoryId: integer("category_id").notNull(), // mileage (car) or (motorcycle)
  claimId: integer("claim_id"), // draft claim the lines were generated into
  createdAt: createdAt(),
});

export const siteVisitDays = pgTable("site_visit_days", {
  id: serial("id").primaryKey(),
  planId: integer("plan_id").notNull(),
  clientSiteId: integer("client_site_id").notNull(),
  visitDate: day("visit_date").notNull(),
});

export const billingEntries = pgTable("billing_entries", {
  id: serial("id").primaryKey(),
  jobCodeId: integer("job_code_id").notNull(),
  invoiceNo: text("invoice_no").notNull(),
  invoiceDate: day("invoice_date").notNull(),
  proposedAmount: money("proposed_amount"),
  amountBilled: money("amount_billed").notNull().default(0),
  notRecoverableAmount: money("not_recoverable_amount").notNull().default(0),
  differenceReason: text("difference_reason"), // client cap | goodwill | timing | written off
  notes: text("notes"),
  recordedById: integer("recorded_by_id").notNull(),
  createdAt: createdAt(),
});

export const billingAllocations = pgTable("billing_allocations", {
  id: serial("id").primaryKey(),
  billingEntryId: integer("billing_entry_id").notNull(),
  claimLineId: integer("claim_line_id").notNull(),
  amount: money("amount").notNull(),
});

export const exportBatches = pgTable(
  "export_batches",
  {
  id: serial("id").primaryKey(),
  batchNo: varchar("batch_no", { length: 32 }).notNull(),
  postingDate: day("posting_date").notNull(),
  lineCount: integer("line_count").notNull(),
  total: money("total").notNull(),
  filePath: text("file_path"),
  exportedById: integer("exported_by_id").notNull(),
  createdAt: createdAt(),
  },
  (t) => [uniqueIndex("export_batch_no_uq").on(t.batchNo)],
);

export const advances = pgTable("advances", {
  id: serial("id").primaryKey(),
  claimantId: integer("claimant_id").notNull(),
  jobCodeId: integer("job_code_id"),
  amount: money("amount").notNull(),
  reason: text("reason").notNull(),
  status: advanceStatusEnum("status").notNull().default("pending"),
  approverId: integer("approver_id"),
  approverComment: text("approver_comment"),
  paidDate: day("paid_date"),
  paymentRef: text("payment_ref"),
  amountSettled: money("amount_settled").notNull().default(0),
  createdAt: createdAt(),
});

/** Outbox: every notification email is written here (in the same transaction as the change), then sent by the mailer. */
export const emailOutbox = pgTable(
  "email_outbox",
  {
    id: serial("id").primaryKey(),
    toUserId: integer("to_user_id"),
    toAddress: text("to_address").notNull(),
    subject: text("subject").notNull(),
    html: text("html").notNull(),
    text: text("text").notNull(),
    status: varchar("status", { length: 16 }).notNull().default("pending"), // pending | sent | failed | not_configured
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("email_outbox_status_idx").on(t.status)],
);

/** Company profile shown in the header, login page and emails. One row. */
export const organisation = pgTable("organisation", {
  id: serial("id").primaryKey(),
  companyName: text("company_name").notNull(),
  logoPath: text("logo_path"), // relative to ./storage; null = built-in default logo
  logoMime: text("logo_mime"),
  updatedById: integer("updated_by_id"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** API keys and similar secrets entered on the Integrations screen, encrypted with the server secret. */
export const integrationSecrets = pgTable(
  "integration_secrets",
  {
    id: serial("id").primaryKey(),
    key: varchar("key", { length: 64 }).notNull(),
    ciphertext: text("ciphertext").notNull(),
    hint: varchar("hint", { length: 16 }), // last 4 characters, for display
    updatedById: integer("updated_by_id"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("integration_secrets_key_uq").on(t.key)],
);

/** Who opened which claim or receipt (confidential work: "who looked, not only who changed"). */
export const viewLog = pgTable(
  "view_log",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").notNull(),
    entity: varchar("entity", { length: 32 }).notNull(), // claim | attachment | pack | project_summary
    entityId: integer("entity_id"),
    createdAt: createdAt(),
  },
  (t) => [index("view_log_entity_idx").on(t.entity, t.entityId)],
);

/** Background jobs: last successful run per job, so daily jobs run once a day. */
export const jobRuns = pgTable(
  "job_runs",
  {
    id: serial("id").primaryKey(),
    job: varchar("job", { length: 64 }).notNull(),
    lastRunOn: day("last_run_on").notNull(),
    lastResult: text("last_result"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("job_runs_job_uq").on(t.job)],
);

/** One row per reminder/warning already sent, so nobody gets the same reminder twice. */
export const sentReminders = pgTable(
  "sent_reminders",
  {
    id: serial("id").primaryKey(),
    key: varchar("key", { length: 160 }).notNull(), // e.g. close:job:12:2027-02-23
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("sent_reminders_key_uq").on(t.key)],
);

/** One-time action links (e.g. approve from email): a token id can be used once. */
export const consumedTokens = pgTable(
  "consumed_tokens",
  {
    id: serial("id").primaryKey(),
    jti: varchar("jti", { length: 64 }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("consumed_tokens_jti_uq").on(t.jti)],
);

/** Public holidays (maintained by administrators), used to flag claims on holidays for awareness. */
export const publicHolidays = pgTable(
  "public_holidays",
  {
    id: serial("id").primaryKey(),
    date: day("date").notNull(),
    name: text("name").notNull(),
    scope: varchar("scope", { length: 40 }).notNull().default("National"), // National | Selangor | Kuala Lumpur | ...
    createdAt: createdAt(),
  },
  (t) => [index("public_holidays_date_idx").on(t.date)],
);

/** Business events for future modules to react to (claim approved, job code closed, invoice recorded...). */
export const events = pgTable(
  "events",
  {
    id: serial("id").primaryKey(),
    type: varchar("type", { length: 48 }).notNull(),
    entity: varchar("entity", { length: 32 }).notNull(),
    entityId: integer("entity_id"),
    actorId: integer("actor_id"),
    payload: jsonb("payload"),
    createdAt: createdAt(),
  },
  (t) => [index("events_type_idx").on(t.type)],
);

/** Advance settled against an approved claim. */
export const advanceSettlements = pgTable("advance_settlements", {
  id: serial("id").primaryKey(),
  advanceId: integer("advance_id").notNull(),
  claimId: integer("claim_id"),
  amount: money("amount").notNull(),
  recordedById: integer("recorded_by_id").notNull(),
  createdAt: createdAt(),
});

export type User = typeof users.$inferSelect;
export type JobCode = typeof jobCodes.$inferSelect;
export type Claim = typeof claims.$inferSelect;
export type ClaimLine = typeof claimLines.$inferSelect;
export type ExpenseCategory = typeof expenseCategories.$inferSelect;
export type PolicyRule = typeof policyRules.$inferSelect;

/** The CSV and payment confirmation use the same immutable claim selection. */
export type PayrollItem = {
  claimId: number;
  claimantId: number;
  claimNo: string;
  employeeNo: string | null;
  staff: string;
  jobCode: string | null;
  approvedAt: string | null;
  approved: number;
  advanceOffset: number;
  net: number;
};

export const payrollRuns = pgTable("payroll_runs", {
  id: serial("id").primaryKey(),
  createdById: integer("created_by_id").notNull(),
  createdAt: createdAt(),
  periodStart: day("period_start"),
  periodEnd: day("period_end"),
  items: jsonb("items").$type<PayrollItem[]>().notNull(),
  downloadedAt: timestamp("downloaded_at", { withTimezone: true }),
  paidAt: timestamp("paid_at", { withTimezone: true }),
  paidById: integer("paid_by_id"),
  paymentDate: day("payment_date"),
  paymentRef: text("payment_ref"),
  voidedAt: timestamp("voided_at", { withTimezone: true }),
  voidedOn: day("voided_on"),
  voidedById: integer("voided_by_id"),
  voidReason: text("void_reason"),
  exportBatchId: integer("export_batch_id"),
  reversalBatchId: integer("reversal_batch_id"),
  payableCode: text("payable_code"),
  clearingCode: text("clearing_code"),
});

export type PayrollRun = typeof payrollRuns.$inferSelect;
