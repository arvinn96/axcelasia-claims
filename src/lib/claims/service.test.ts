import { beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import { eq } from "drizzle-orm";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";
import type { DB } from "@/db";
import { seedIfEmpty } from "@/db/seed";
import { addClaimLine, recalcClaim } from "./service";
import { runChecks } from "./checks";
import { submitClaim } from "./submit";
import { createSiteVisitPlan } from "./sitevisits";
import { activePolicyVersion, rulesFor } from "./policy";
import { benefitBalances } from "./balances";

process.env.CLAIMS_TODAY = "2026-12-10";
delete process.env.DOCAI_EXPENSE_PROCESSOR_ID;

let db: DB;
const cat = async (code: string) => (await db.select().from(schema.expenseCategories).where(eq(schema.expenseCategories.code, code)))[0];
const user = async (id: number) => (await db.select().from(schema.users).where(eq(schema.users.id, id)))[0];
const newClaim = async (claimantId: number, jobCodeId: number | null, no: string) =>
  (await db.insert(schema.claims).values({ claimNo: no, claimantId, jobCodeId, status: "draft" }).returning())[0];

beforeAll(async () => {
  const client = new PGlite();
  const d = drizzle(client, { schema });
  await migrate(d, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  db = d as unknown as DB;
  await seedIfEmpty(db);
}, 60000);

describe("policy lookup", () => {
  it("finds the published version and rules", async () => {
    const v = await activePolicyVersion(db, "2026-12-01");
    expect(v?.versionNo).toBe(1);
    expect(await activePolicyVersion(db, "2025-12-01")).toBeNull();
    const car = await cat("MILEAGE_CAR");
    const rules = await rulesFor(db, v!.id, car.id, null, "C");
    expect(rules.find((r) => r.ruleType === "rate_per_unit")?.amount).toBe(0.8);
  });
});

describe("claim flow as Aisyah", () => {
  it("mileage + parking, checks, submit", async () => {
    const aisyah = await user(6);
    const c = await newClaim(6, 1, "T-1");
    const car = await cat("MILEAGE_CAR");
    const park = await cat("PARKING_TOLL");
    const [site] = await db.select().from(schema.clientSites).where(eq(schema.clientSites.jobCodeId, 1));
    const m = await addClaimLine(db, { claimId: c.id, expenseDate: "2026-12-03", categoryId: car.id, quantity: 30, chargeable: true, clientSiteId: site.id });
    expect(m.ok).toBe(true);
    const p = await addClaimLine(db, { claimId: c.id, expenseDate: "2026-12-03", categoryId: park.id, amountRequested: 8, chargeable: true });
    expect(p.ok).toBe(true);
    await runChecks(db, c.id);
    let rows = await db.select().from(schema.checks).where(eq(schema.checks.claimId, c.id));
    expect(rows.some((r) => r.checkType === "receipt_missing" && r.result === "red")).toBe(true);
    expect(rows.some((r) => r.checkType === "mileage" && r.result === "red")).toBe(false); // 30 vs 24 km = 25%, amber
    expect(rows.find((r) => r.checkType === "mileage")?.result).toBe("amber");
    expect(rows.some((r) => r.checkType === "ai_receipt")).toBe(false);

    let res = await submitClaim(db, aisyah, c.id);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors.join(" ")).toContain("receipt is required");

    await db.insert(schema.attachments).values({ claimId: c.id, claimLineId: p.ok ? p.lineId : 0, uploaderId: 6, fileName: "r.pdf", filePath: "x", sha256: "a".repeat(64), status: "linked" });
    res = await submitClaim(db, aisyah, c.id);
    expect(res.ok).toBe(true);
    const [after] = await db.select().from(schema.claims).where(eq(schema.claims.id, c.id));
    expect(after.status).toBe("with_approver");
    expect(after.submittedAt).not.toBeNull();
    expect(after.totalClaimable).toBe(24 + 0 + 8 > 0 ? 32 : 0); // 30 km x 0.8 = 24 + 8
    rows = await db.select().from(schema.checks).where(eq(schema.checks.claimId, c.id));
    expect(rows.length).toBeGreaterThan(0);
    const appr = await db.select().from(schema.approvals).where(eq(schema.approvals.claimId, c.id));
    expect(appr[0].action).toBe("submit");
    const notes = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, 5));
    expect(notes.length).toBeGreaterThan(0);
  });

  it("detects duplicate receipt file", async () => {
    const c = await newClaim(6, 1, "T-1b");
    const park = await cat("PARKING_TOLL");
    const p = await addClaimLine(db, { claimId: c.id, expenseDate: "2026-12-04", categoryId: park.id, amountRequested: 9, chargeable: true });
    await db.insert(schema.attachments).values({ claimId: c.id, claimLineId: p.ok ? p.lineId : 0, uploaderId: 6, fileName: "r.pdf", filePath: "x", sha256: "a".repeat(64), status: "linked" });
    await runChecks(db, c.id);
    const rows = await db.select().from(schema.checks).where(eq(schema.checks.claimId, c.id));
    expect(rows.some((r) => r.checkType === "receipt_duplicate" && r.result === "red")).toBe(true);
  });

  it("benefit claim over yearly cap is capped", async () => {
    const c = await newClaim(6, null, "T-2");
    const med = await cat("MEDICAL");
    const r = await addClaimLine(db, { claimId: c.id, expenseDate: "2026-12-05", categoryId: med.id, amountRequested: 1200, chargeable: false });
    expect(r.ok).toBe(true);
    const [line] = await db.select().from(schema.claimLines).where(eq(schema.claimLines.claimId, c.id));
    expect(line.amountClaimable).toBe(1000);
    expect(line.calcNote).toContain("capped to RM 1,000.00");
    expect(line.glAccountId).not.toBeNull();
    await runChecks(db, c.id);
    const rows = await db.select().from(schema.checks).where(eq(schema.checks.claimId, c.id));
    expect(rows.some((x) => x.checkType === "limit" && x.result === "amber")).toBe(true);
    const aisyah = await user(6);
    expect((await submitClaim(db, aisyah, c.id)).ok).toBe(false); // no receipt
    const bal = await benefitBalances(db, 6, "2026-12-10");
    expect(bal.find((b) => b.name === "Medical claim")?.limit).toBe(1000);
  });

  it("usage from other submitted claims reduces the cap", async () => {
    const c = await newClaim(6, null, "T-2b");
    const med = await cat("MEDICAL");
    await db.update(schema.claims).set({ status: "with_approver" }).where(eq(schema.claims.claimNo, "T-2"));
    const r = await addClaimLine(db, { claimId: c.id, expenseDate: "2026-12-06", categoryId: med.id, amountRequested: 50, chargeable: false });
    expect(r.ok).toBe(true);
    const [line] = await db.select().from(schema.claimLines).where(eq(schema.claimLines.claimId, c.id));
    expect(line.amountClaimable).toBe(0);
    const bal = await benefitBalances(db, 6, "2026-12-10");
    expect(bal.find((b) => b.name === "Medical claim")?.remaining).toBe(0);
  });
});

describe("job window", () => {
  it("closed job code is refused at submit", async () => {
    const ben = await user(7);
    const c = await newClaim(7, 3, "T-3");
    const park = await cat("PARKING_TOLL");
    await addClaimLine(db, { claimId: c.id, expenseDate: "2026-06-10", categoryId: park.id, amountRequested: 10, chargeable: true });
    await db.insert(schema.attachments).values({ claimId: c.id, claimLineId: (await db.select().from(schema.claimLines).where(eq(schema.claimLines.claimId, c.id)))[0].id, uploaderId: 7, fileName: "q.pdf", filePath: "x", sha256: "b".repeat(64), status: "linked" });
    const res = await submitClaim(db, ben, c.id);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors.join(" ")).toContain("closed");
  });
});

describe("site visit plan", () => {
  it("creates lines per day per location", async () => {
    const aisyah = await user(6);
    const car = await cat("MILEAGE_CAR");
    const sites = await db.select().from(schema.clientSites).where(eq(schema.clientSites.jobCodeId, 1));
    const r = await createSiteVisitPlan(db, aisyah, {
      jobCodeId: 1,
      categoryId: car.id,
      startOfficeId: 1,
      visits: [
        { siteId: sites[0].id, dates: ["2026-11-10", "2026-11-11", "2026-11-12"] },
        { siteId: sites[1].id, dates: ["2026-11-12"] },
      ],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const lines = await db.select().from(schema.claimLines).where(eq(schema.claimLines.siteVisitPlanId, r.planId));
    expect(lines).toHaveLength(4);
    expect(lines.reduce((a, l) => a + l.amountClaimable, 0)).toBeCloseTo((24 * 3 + 50) * 0.8, 2);
    const rows = await db.select().from(schema.checks).where(eq(schema.checks.claimId, r.claimId));
    expect(rows.some((x) => x.checkType === "route")).toBe(true);
    const days = await db.select().from(schema.siteVisitDays).where(eq(schema.siteVisitDays.planId, r.planId));
    expect(days).toHaveLength(4);
    const [again] = await recalcClaim(db, r.claimId).then(() => db.select().from(schema.claims).where(eq(schema.claims.id, r.claimId)));
    expect(r.claimId).toBe((await db.select().from(schema.claims).where(eq(schema.claims.claimNo, "T-1b")))[0].id); expect(again.totalClaimable).toBeCloseTo(106.6, 2);
  });
});

describe("returned claim resubmission window", () => {
  it("allows a returned claim submitted before close, refuses a draft", async () => {
    const { lineWindow } = await import("./checks");
    const [job] = await db.select().from(schema.jobCodes).where(eq(schema.jobCodes.id, 3)); // closed 2026-10-30
    expect(lineWindow(job, { status: "draft", submittedAt: null }, "2026-06-10").ok).toBe(false);
    expect(lineWindow(job, { status: "returned", submittedAt: new Date("2026-10-01T00:00:00Z") }, "2026-06-10").ok).toBe(true);
    expect(lineWindow(job, { status: "returned", submittedAt: new Date("2026-11-15T00:00:00Z") }, "2026-06-10").ok).toBe(false);
  });
});

describe("review fixes", () => {
  it("flags a staff-entered site and a repeated line within the same claim", async () => {
    const car = await cat("MILEAGE_CAR");
    const park = await cat("PARKING_TOLL");
    const [site] = await db.insert(schema.clientSites).values({ jobCodeId: 1, label: "Staff site", address: "x", returnKmFromOffice: 40, measuredBy: "staff", createdById: 6 }).returning();
    const c = await newClaim(6, 1, "T-9");
    await addClaimLine(db, { claimId: c.id, expenseDate: "2026-12-02", categoryId: car.id, quantity: 40, chargeable: true, clientSiteId: site.id });
    await addClaimLine(db, { claimId: c.id, expenseDate: "2026-12-02", categoryId: park.id, amountRequested: 5, chargeable: true });
    await addClaimLine(db, { claimId: c.id, expenseDate: "2026-12-02", categoryId: park.id, amountRequested: 5, chargeable: true });
    await runChecks(db, c.id);
    const rows = await db.select().from(schema.checks).where(eq(schema.checks.claimId, c.id));
    expect(rows.find((r) => r.checkType === "mileage")?.message).toBe("Distance for Staff site was entered by staff and is not yet confirmed by an administrator.");
    expect(rows.filter((r) => r.checkType === "duplicate" && r.message === "Same expense appears twice in this claim.")).toHaveLength(2);
  });

  it("refuses future dates and delegates without an active delegation", async () => {
    const park = await cat("PARKING_TOLL");
    const c = await newClaim(6, 1, "T-10");
    const r = await addClaimLine(db, { claimId: c.id, expenseDate: "2026-12-11", categoryId: park.id, amountRequested: 5, chargeable: true });
    expect(r.ok).toBe(false);
    const { canEditClaim } = await import("./access");
    const ben = await user(7);
    const claim = { ...c, preparedById: 7 };
    expect(await canEditClaim(db, ben, claim)).toBe(false);
    await db.insert(schema.delegations).values({ delegateId: 7, onBehalfOfId: 6, validFrom: "2026-11-01", validTo: "2026-12-01" });
    expect(await canEditClaim(db, ben, claim)).toBe(false); // ended
    await db.insert(schema.delegations).values({ delegateId: 7, onBehalfOfId: 6, validFrom: "2026-12-01", validTo: null });
    expect(await canEditClaim(db, ben, claim)).toBe(true);
  });

  it("uses the code name for confidential jobs and skips days already claimed", async () => {
    const [stream] = await db.select().from(schema.jobCodes).where(eq(schema.jobCodes.id, 1));
    const [job] = await db.insert(schema.jobCodes).values({ streamId: stream.streamId, code: "CONF-1", name: "Secret client", confidential: true, codeName: "Project Falcon", startDate: "2026-01-01", endDate: "2027-12-31", status: "active" }).returning();
    await db.insert(schema.jobCodeMembers).values({ jobCodeId: job.id, userId: 8, role: "member" });
    const [site] = await db.insert(schema.clientSites).values({ jobCodeId: job.id, label: "Secret HQ", address: "x", returnKmFromOffice: 20, measuredBy: "google" }).returning();
    const car = await cat("MILEAGE_CAR");
    const u = await user(8);
    const first = await createSiteVisitPlan(db, u, { jobCodeId: job.id, categoryId: car.id, startOfficeId: 1, visits: [{ siteId: site.id, dates: ["2026-12-01"] }] });
    expect(first.ok).toBe(true);
    const second = await createSiteVisitPlan(db, u, { jobCodeId: job.id, categoryId: car.id, startOfficeId: 1, visits: [{ siteId: site.id, dates: ["2026-12-01", "2026-12-02"] }] });
    expect(second.ok).toBe(true);
    if (!second.ok || !first.ok) return;
    expect(second.lines).toBe(1);
    expect(second.skipped).toHaveLength(1);
    const lines = await db.select().from(schema.claimLines).where(eq(schema.claimLines.claimId, first.claimId));
    expect(lines.map((l) => l.description)).toEqual(["Office → Project Falcon site 1 → office", "Office → Project Falcon site 1 → office"]);
    const all = await createSiteVisitPlan(db, u, { jobCodeId: job.id, categoryId: car.id, startOfficeId: 1, visits: [{ siteId: site.id, dates: ["2026-12-01"] }] });
    expect(all.ok).toBe(false);
  });

  it("a second submit is refused", async () => {
    const park = await cat("PARKING_TOLL");
    const c = await newClaim(6, 1, "T-11");
    const l = await addClaimLine(db, { claimId: c.id, expenseDate: "2026-12-03", categoryId: park.id, amountRequested: 5, chargeable: true });
    await db.insert(schema.attachments).values({ claimId: c.id, claimLineId: l.ok ? l.lineId : 0, uploaderId: 6, fileName: "z.pdf", filePath: "x", sha256: "c".repeat(64), status: "linked" });
    const aisyah = await user(6);
    expect((await submitClaim(db, aisyah, c.id)).ok).toBe(true);
    const again = await submitClaim(db, aisyah, c.id);
    expect(again.ok).toBe(false);
  });
});

describe("Google receipt reading results", () => {
  it("turns stored receipt facts into a receipt check", async () => {
    const c = await newClaim(6, 1, "T-GDOC");
    const park = await cat("PARKING_TOLL");
    const r = await addClaimLine(db, { claimId: c.id, expenseDate: "2026-12-04", categoryId: park.id, amountRequested: 84, chargeable: true });
    expect(r.ok).toBe(true);
    const [line] = await db.select().from(schema.claimLines).where(eq(schema.claimLines.claimId, c.id));
    await db.insert(schema.attachments).values({
      claimId: c.id, claimLineId: line.id, uploaderId: 6, fileName: "toll.pdf", filePath: "x/toll.pdf", mime: "application/pdf", sha256: "f".repeat(64), status: "linked",
      extracted: { source: "google_docai", supplier: "PLUS", date: "2026-12-04", total: 48, currency: "MYR", tax: null, confidence: 0.95 },
    });
    await runChecks(db, c.id);
    const rows = await db.select().from(schema.checks).where(eq(schema.checks.claimId, c.id));
    const m = rows.find((x) => x.checkType === "receipt_match");
    expect(m?.result).toBe("red");
    expect(m?.message).toContain("RM 48.00");
  });
});
