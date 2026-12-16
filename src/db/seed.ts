import { sql } from "drizzle-orm";
import type { DB } from "./index";
import * as s from "./schema";
import { SETTING_DEFAULTS } from "@/lib/settings";
import { usernameFromName } from "@/lib/login/username";

/**
 * Sample data so every screen has something to show on first start.
 * Rates and caps marked "Sample" are placeholders until the real staff policy is loaded.
 */
export async function seedIfEmpty(db: DB) {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(s.users);
  if (n > 0) return;

  await db.insert(s.organisation).values({ companyName: "Axcelasia" });

  // ---------------------------------------------------------------- office
  const [office] = await db
    .insert(s.offices)
    .values({
      name: "Axcelasia, Phileo Damansara",
      address: "Unit 301, Level 3, Block E, Pusat Perdagangan Phileo Damansara, 9 Jalan 16/11, Off Jalan Damansara, 46350 Petaling Jaya, Selangor",
      lat: 3.1291,
      lng: 101.6435,
      isDefault: true,
    })
    .returning();

  // ----------------------------------------------------------------- users
  // Usernames are first names, see usernameFromName ("Aina Abdullah" -> aina, "Farid Hassan" -> farid; a clash gets the
  // surname letter, e.g. aina.r). Starting password = username + INITIAL_PASSWORD_SUFFIX.
  const takenUsernames = new Set<string>();
  const mk = (v: Partial<typeof s.users.$inferInsert> & { email: string; name: string }) => {
    const username = usernameFromName(v.name, takenUsernames);
    takenUsernames.add(username);
    return { baseOfficeId: office.id, username, ...v };
  };
  const [admin, finance, dina] = await db
    .insert(s.users)
    .values([
      mk({ employeeNo: "A001", email: "aina.admin@axcelasia.com", name: "Aina Abdullah", title: "Operations Administrator", grade: "E", isAdmin: true }),
      mk({ employeeNo: "F001", email: "farid.finance@axcelasia.com", name: "Farid Hassan", title: "Finance Manager", grade: "M", isFinance: true }),
      mk({ employeeNo: "D001", email: "dina.director@axcelasia.com", name: "Dina Lim", title: "Director", grade: "D" }),
    ])
    .returning();
  const [sam] = await db
    .insert(s.users)
    .values(mk({ employeeNo: "S001", email: "sam.senior@axcelasia.com", name: "Samuel Wong", title: "Senior Manager", grade: "SM", reportsToId: dina.id }))
    .returning();
  const [mei] = await db
    .insert(s.users)
    .values(mk({ employeeNo: "M001", email: "mei.manager@axcelasia.com", name: "Mei Ling Chan", title: "Manager", grade: "M", reportsToId: sam.id }))
    .returning();
  const [aisyah, ben, chandra] = await db
    .insert(s.users)
    .values([
      mk({ employeeNo: "C001", email: "aisyah.rahman@axcelasia.com", name: "Aisyah Rahman", title: "Consultant", grade: "C", reportsToId: mei.id, homeAddress: "Taman Tun Dr Ismail, Kuala Lumpur" }),
      mk({ employeeNo: "C002", email: "ben.tan@axcelasia.com", name: "Ben Tan", title: "Senior Consultant", grade: "SC", reportsToId: mei.id, homeAddress: "Subang Jaya, Selangor" }),
      mk({ employeeNo: "C003", email: "chandra.kumar@axcelasia.com", name: "Chandra Kumar", title: "Consultant", grade: "C", reportsToId: sam.id, homeAddress: "Puchong, Selangor" }),
    ])
    .returning();
  await db.update(s.users).set({ reportsToId: dina.id }).where(sql`${s.users.id} in (${admin.id}, ${finance.id})`);

  // ------------------------------------------------------------ GL accounts
  const glDefs: Array<[string, string]> = [
    ["5401", "Recoverable accommodation"], ["6401", "Accommodation"],
    ["5402", "Recoverable airfare"], ["6402", "Airfare"],
    ["5403", "Recoverable entertainment"], ["6403", "Entertainment"],
    ["5410", "Recoverable travel - mileage"], ["6410", "Staff travel - mileage"],
    ["5411", "Recoverable parking and toll"], ["6411", "Parking and toll"],
    ["5412", "Recoverable public transport"], ["6412", "Public transport"],
    ["5430", "Recoverable subsistence"], ["6430", "Subsistence"],
    ["5431", "Recoverable overseas subsistence"], ["6431", "Overseas subsistence"],
    ["5499", "Recoverable other expenses"], ["6499", "Other expenses"],
    ["6510", "Staff medical"], ["6511", "Staff optical and dental"], ["6512", "Bereavement assistance"],
    ["6513", "Mobile phone"], ["6514", "Professional certification"], ["6515", "Subscriptions and memberships"],
    ["2150", "Staff claims payable"],
  ];
  const gl = await db.insert(s.glAccounts).values(glDefs.map(([code, name]) => ({ code, name }))).returning();
  const G = (code: string) => gl.find((g) => g.code === code)!.id;

  // ------------------------------------------------------------- categories
  type Cat = typeof s.expenseCategories.$inferInsert;
  const catDefs: Cat[] = [
    { code: "ACCOMMODATION", name: "Accommodation", kind: "project", unit: "amount", glChargeableId: G("5401"), glNonChargeableId: G("6401") },
    { code: "AIRFARE", name: "Airfare", kind: "project", unit: "amount", glChargeableId: G("5402"), glNonChargeableId: G("6402") },
    { code: "ENTERTAINMENT", name: "Entertainment claim", kind: "project", unit: "amount", glChargeableId: G("5403"), glNonChargeableId: G("6403") },
    { code: "MILEAGE_CAR", name: "Mileage claim (car)", kind: "project", unit: "km", needsReceipt: false, isMileage: true, glChargeableId: G("5410"), glNonChargeableId: G("6410") },
    { code: "MILEAGE_MOTORCYCLE", name: "Mileage claim (motorcycle)", kind: "project", unit: "km", needsReceipt: false, isMileage: true, glChargeableId: G("5410"), glNonChargeableId: G("6410") },
    { code: "PARKING_TOLL", name: "Parking and toll", kind: "project", unit: "amount", isToll: true, glChargeableId: G("5411"), glNonChargeableId: G("6411") },
    { code: "PUBLIC_TRANSPORT", name: "Public transportation", kind: "project", unit: "amount", needsReceipt: false, glChargeableId: G("5412"), glNonChargeableId: G("6412") },
    { code: "SUBSISTENCE", name: "Subsistence allowance", kind: "project", unit: "days", needsReceipt: false, glChargeableId: G("5430"), glNonChargeableId: G("6430") },
    { code: "OTHERS", name: "Others", kind: "project", unit: "amount", glChargeableId: G("5499"), glNonChargeableId: G("6499") },
    { code: "MEDICAL", name: "Medical claim", kind: "benefit", unit: "amount", glNonChargeableId: G("6510") },
    { code: "OPTICAL_DENTAL", name: "Optical and dental treatment", kind: "benefit", unit: "amount", glNonChargeableId: G("6511") },
    { code: "BEREAVEMENT", name: "Bereavement assistance", kind: "benefit", unit: "amount", glNonChargeableId: G("6512") },
    { code: "MOBILE_PHONE", name: "Mobile phone claim", kind: "benefit", unit: "amount", glNonChargeableId: G("6513") },
    { code: "PROF_CERT", name: "Professional certification programme", kind: "benefit", unit: "amount", glNonChargeableId: G("6514") },
    { code: "SUBSCRIPTION", name: "Subscription fee / membership fee", kind: "benefit", unit: "amount", glNonChargeableId: G("6515") },
  ];
  const cats = await db.insert(s.expenseCategories).values(catDefs.map((c, i) => ({ ...c, sortOrder: i }))).returning();
  const C = (code: string) => cats.find((c) => c.code === code)!.id;

  const zones = await db
    .insert(s.categorySubtypes)
    .values(
      [
        "Peninsular Malaysia",
        "Sabah and Sarawak",
        "Overseas Tier 1: Brunei and Singapore",
        "Overseas Tier 2: Asia Pacific",
        "Overseas Tier 3: Korea, Japan, Middle East, Africa, Europe",
        "Australia & New Zealand, Americas",
      ].map((name, i) => ({
        categoryId: C("SUBSISTENCE"),
        name,
        sortOrder: i,
        glChargeableId: i >= 2 ? G("5431") : G("5430"),
        glNonChargeableId: i >= 2 ? G("6431") : G("6430"),
      })),
    )
    .returning();

  // ----------------------------------------------------------------- policy
  const [policy] = await db
    .insert(s.policyVersions)
    .values({
      versionNo: 1,
      title: "Staff claims policy 2026 (sample values, replace with the real policy)",
      effectiveFrom: "2026-01-01",
      status: "published",
      notes: "Placeholder rates and caps so the calculator can be tested.",
      publishedById: admin.id,
      publishedAt: new Date("2026-01-01T00:00:00Z"),
    })
    .returning();
  const zoneRates = [60, 80, 150, 200, 300, 300];
  type Rule = Omit<typeof s.policyRules.$inferInsert, "policyVersionId">;
  const rules: Rule[] = [
    { categoryId: C("MILEAGE_CAR"), ruleType: "rate_per_unit", amount: 0.8, clauseRef: "Sample 5.1" },
    { categoryId: C("MILEAGE_MOTORCYCLE"), ruleType: "rate_per_unit", amount: 0.4, clauseRef: "Sample 5.2" },
    ...zones.map((z, i): Rule => ({ categoryId: C("SUBSISTENCE"), subtypeId: z.id, ruleType: "rate_per_unit", amount: zoneRates[i], clauseRef: "Sample 6.1" })),
    { categoryId: C("ACCOMMODATION"), ruleType: "cap_per_day", amount: 350, clauseRef: "Sample 6.3" },
    { categoryId: C("ENTERTAINMENT"), ruleType: "cap_per_transaction", amount: 300, clauseRef: "Sample 7.1" },
    { categoryId: C("PUBLIC_TRANSPORT"), ruleType: "receipt_threshold", amount: 20, clauseRef: "Sample 5.4" },
    { categoryId: C("MEDICAL"), ruleType: "cap_per_year", amount: 1000, clauseRef: "Sample 9.1" },
    { categoryId: C("OPTICAL_DENTAL"), ruleType: "cap_per_year", amount: 500, clauseRef: "Sample 9.2" },
    { categoryId: C("MOBILE_PHONE"), ruleType: "cap_per_month", amount: 150, clauseRef: "Sample 9.3" },
    { categoryId: C("PROF_CERT"), ruleType: "cap_per_year", amount: 3000, clauseRef: "Sample 9.4" },
  ];
  await db.insert(s.policyRules).values(rules.map((r) => ({ ...r, policyVersionId: policy.id })));

  // --------------------------------------------------- client billing rates
  await db.insert(s.billingRateCards).values([
    { level: "firm", categoryId: C("MILEAGE_CAR"), rate: 0.9, effectiveFrom: "2026-01-01" },
    { level: "firm", categoryId: C("MILEAGE_MOTORCYCLE"), rate: 0.5, effectiveFrom: "2026-01-01" },
  ]);

  // ---------------------------------------------------------------- settings
  await db.insert(s.settings).values(
    Object.entries(SETTING_DEFAULTS).map(([key, value]) => ({ key, value, level: "firm" as const, effectiveFrom: "2026-01-01", changedById: admin.id, reason: "Initial set-up" })),
  );

  // ------------------------------------------------- clients, streams, jobs
  const [abc, xyz, def] = await db
    .insert(s.clients)
    .values([
      { code: "ABC", name: "ABC Berhad" },
      { code: "XYZ", name: "XYZ Holdings Berhad" },
      { code: "DEF", name: "DEF Berhad" },
    ])
    .returning();
  const [abcIa, abcRisk, xyzGov, defDeal] = await db
    .insert(s.streams)
    .values([
      { clientId: abc.id, name: "Internal audit" },
      { clientId: abc.id, name: "Risk advisory" },
      { clientId: xyz.id, name: "Governance" },
      { clientId: def.id, name: "Transaction advisory" },
    ])
    .returning();
  const [jIa, jRisk, jGov, jNew, jConf] = await db
    .insert(s.jobCodes)
    .values([
      { streamId: abcIa.id, code: "ABC-2026-11", name: "Internal audit FY2026", startDate: "2026-11-01", endDate: "2027-01-31", bufferDays: 30, status: "active", engagementFee: 500000, billingBasis: "percent_fee" },
      { streamId: abcRisk.id, code: "ABC-2026-07", name: "Enterprise risk assessment", startDate: "2026-07-01", endDate: "2026-11-30", bufferDays: 30, status: "active", engagementFee: 180000, billingBasis: "itemised" },
      { streamId: xyzGov.id, code: "XYZ-2026-02", name: "Board governance review", startDate: "2026-03-01", endDate: "2026-09-30", bufferDays: 30, status: "active", engagementFee: 120000, billingBasis: "percent_fee" },
      { streamId: xyzGov.id, code: "XYZ-2027-01", name: "Sustainability reporting", startDate: "2027-01-05", endDate: "2027-03-31", bufferDays: 30, status: "draft", engagementFee: 90000, billingBasis: "percent_fee" },
      { streamId: defDeal.id, code: "DEF-2026-10", name: "Due diligence", startDate: "2026-10-01", endDate: "2027-02-28", bufferDays: 30, status: "active", engagementFee: 250000, billingBasis: "fixed", fixedBillingAmount: 5000, confidential: true, codeName: "Project Falcon" },
    ])
    .returning();

  await db.insert(s.jobCodeMembers).values([
    { jobCodeId: jIa.id, userId: dina.id, role: "lead", addedById: admin.id },
    { jobCodeId: jIa.id, userId: sam.id, role: "approver", addedById: admin.id },
    { jobCodeId: jIa.id, userId: mei.id, role: "approver", addedById: admin.id },
    { jobCodeId: jIa.id, userId: aisyah.id, role: "member", addedById: admin.id },
    { jobCodeId: jIa.id, userId: ben.id, role: "member", addedById: admin.id },
    { jobCodeId: jRisk.id, userId: sam.id, role: "lead", addedById: admin.id },
    { jobCodeId: jRisk.id, userId: mei.id, role: "approver", addedById: admin.id },
    { jobCodeId: jRisk.id, userId: aisyah.id, role: "member", addedById: admin.id },
    { jobCodeId: jRisk.id, userId: chandra.id, role: "member", addedById: admin.id },
    { jobCodeId: jGov.id, userId: dina.id, role: "lead", addedById: admin.id },
    { jobCodeId: jGov.id, userId: ben.id, role: "member", addedById: admin.id },
    { jobCodeId: jNew.id, userId: dina.id, role: "lead", addedById: admin.id },
    { jobCodeId: jConf.id, userId: dina.id, role: "lead", addedById: admin.id },
    { jobCodeId: jConf.id, userId: sam.id, role: "approver", addedById: admin.id },
    { jobCodeId: jConf.id, userId: chandra.id, role: "member", addedById: admin.id },
  ]);

  const [siteHq, siteShah] = await db
    .insert(s.clientSites)
    .values([
      { jobCodeId: jIa.id, label: "Site 1: ABC HQ, Kuala Lumpur", address: "Menara ABC, Jalan Tun Razak, 50400 Kuala Lumpur", returnKmFromOffice: 24, createdById: admin.id },
      { jobCodeId: jIa.id, label: "Site 2: ABC plant, Shah Alam", address: "Seksyen 15, 40200 Shah Alam, Selangor", returnKmFromOffice: 50, createdById: admin.id },
      { jobCodeId: jRisk.id, label: "Site 1: ABC HQ, Kuala Lumpur", address: "Menara ABC, Jalan Tun Razak, 50400 Kuala Lumpur", returnKmFromOffice: 24, createdById: admin.id },
      { jobCodeId: jConf.id, label: "Site 1: DEF office, Seremban", address: "Jalan Dato Bandar Tunggal, 70000 Seremban, Negeri Sembilan", returnKmFromOffice: 140, createdById: admin.id },
    ])
    .returning();

  // ----------------------------------------------------------- sample claims
  // 1. Ben: submitted, waiting for approval (mileage + toll on ABC-2026-11)
  const [c1] = await db
    .insert(s.claims)
    .values({ claimNo: "CLM-2026-00001", claimantId: ben.id, jobCodeId: jIa.id, title: "ABC fieldwork, week of 30 Nov", status: "with_approver", totalRequested: 74.4, totalClaimable: 74.4, submittedAt: new Date("2026-12-07T09:00:00Z") })
    .returning();
  await db.insert(s.claimLines).values([
    { claimId: c1.id, expenseDate: "2026-12-01", categoryId: C("MILEAGE_CAR"), description: "Office to ABC HQ and back", quantity: 24, unitRate: 0.8, amountRequested: 19.2, amountMyr: 19.2, amountClaimable: 19.2, policyVersionId: policy.id, glAccountId: G("5410"), clientSiteId: siteHq.id, calcNote: "24 km x RM 0.80" },
    { claimId: c1.id, expenseDate: "2026-12-02", categoryId: C("MILEAGE_CAR"), description: "Office to ABC plant and back", quantity: 50, unitRate: 0.8, amountRequested: 40, amountMyr: 40, amountClaimable: 40, policyVersionId: policy.id, glAccountId: G("5410"), clientSiteId: siteShah.id, calcNote: "50 km x RM 0.80" },
    { claimId: c1.id, expenseDate: "2026-12-02", categoryId: C("PARKING_TOLL"), description: "Toll, Federal Highway", amountRequested: 15.2, amountMyr: 15.2, amountClaimable: 15.2, policyVersionId: policy.id, glAccountId: G("5411") },
  ]);
  await db.insert(s.checks).values([
    { claimId: c1.id, checkType: "job_window", result: "green", message: "Job code ABC-2026-11 is open and all dates are inside the project period." },
  ]);
  await db.insert(s.approvals).values({ claimId: c1.id, actorId: ben.id, action: "submit" });

  // 2. Aisyah: approved on ABC-2026-07, ready to bill
  const [c2] = await db
    .insert(s.claims)
    .values({ claimNo: "CLM-2026-00002", claimantId: aisyah.id, jobCodeId: jRisk.id, title: "Risk workshop, November", status: "approved", totalRequested: 293.6, totalClaimable: 283.6, totalApproved: 283.6, submittedAt: new Date("2026-11-28T09:00:00Z"), decidedAt: new Date("2026-12-01T09:00:00Z"), decidedById: mei.id })
    .returning();
  await db.insert(s.claimLines).values([
    { claimId: c2.id, expenseDate: "2026-11-20", categoryId: C("MILEAGE_CAR"), description: "Office to ABC HQ and back", quantity: 24, unitRate: 0.8, amountRequested: 19.2, amountMyr: 19.2, amountClaimable: 19.2, amountApproved: 19.2, lineStatus: "approved", billingStatus: "ready", policyVersionId: policy.id, glAccountId: G("5410"), calcNote: "24 km x RM 0.80" },
    { claimId: c2.id, expenseDate: "2026-11-21", categoryId: C("MILEAGE_CAR"), description: "Office to ABC HQ and back", quantity: 24, unitRate: 0.8, amountRequested: 19.2, amountMyr: 19.2, amountClaimable: 19.2, amountApproved: 19.2, lineStatus: "approved", billingStatus: "ready", policyVersionId: policy.id, glAccountId: G("5410"), calcNote: "24 km x RM 0.80" },
    { claimId: c2.id, expenseDate: "2026-11-21", categoryId: C("ENTERTAINMENT"), description: "Workshop lunch with client risk team", amountRequested: 255.2, amountMyr: 255.2, amountClaimable: 245.2, amountApproved: 245.2, lineStatus: "approved", billingStatus: "ready", policyVersionId: policy.id, glAccountId: G("5403"), calcNote: "Sample: service charge RM 10 not claimable" },
  ]);
  await db.insert(s.approvals).values([
    { claimId: c2.id, actorId: aisyah.id, action: "submit" },
    { claimId: c2.id, actorId: mei.id, action: "approve", comment: "OK" },
  ]);

  // 3. Aisyah: draft medical (benefit) claim
  await db.insert(s.claims).values({ claimNo: "CLM-2026-00003", claimantId: aisyah.id, jobCodeId: null, title: "Clinic visit", status: "draft" });

  // Run the normal checks so seeded claims look like real ones.
  const { runChecks } = await import("@/lib/claims/checks");
  for (const c of [c1, c2]) await runChecks(db, c.id);

  // 4. Chandra: pending advance for Seremban fieldwork
  await db.insert(s.advances).values({ claimantId: chandra.id, jobCodeId: jConf.id, amount: 500, reason: "Fieldwork in Seremban, week of 14 Dec" });
}
