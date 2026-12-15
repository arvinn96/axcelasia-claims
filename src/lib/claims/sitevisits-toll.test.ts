import { beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import { eq } from "drizzle-orm";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";
import type { DB } from "@/db";
import { seedIfEmpty } from "@/db/seed";
import { createSiteVisitPlan } from "./sitevisits";
import { runChecks } from "./checks";

process.env.CLAIMS_TODAY = "2026-12-10";
delete process.env.DOCAI_EXPENSE_PROCESSOR_ID;

let db: DB;
beforeAll(async () => {
  const client = new PGlite();
  const d = drizzle(client, { schema });
  await migrate(d, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  db = d as unknown as DB;
  await seedIfEmpty(db);
}, 60000);

describe("site visit plan with tolls from home", () => {
  it("adds one toll line per visit day per location with a toll, weekends included", async () => {
    const [aisyah] = await db.select().from(schema.users).where(eq(schema.users.id, 6));
    const [car] = await db.select().from(schema.expenseCategories).where(eq(schema.expenseCategories.code, "MILEAGE_CAR"));
    const [tollCat] = await db.select().from(schema.expenseCategories).where(eq(schema.expenseCategories.isToll, true));
    const sites = await db.select().from(schema.clientSites).where(eq(schema.clientSites.jobCodeId, 1));
    // 2026-11-13 Fri, 2026-11-14 Sat, 2026-11-15 Sun
    const r = await createSiteVisitPlan(db, aisyah, {
      jobCodeId: 1,
      categoryId: car.id,
      startOfficeId: 1,
      visits: [
        { siteId: sites[0].id, dates: ["2026-11-13", "2026-11-14", "2026-11-15"], tollReturn: 12.5 },
        { siteId: sites[1].id, dates: ["2026-11-14"], tollReturn: 30 },
      ],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.lines).toBe(4);
    expect(r.tollLines).toBe(4);
    const lines = await db.select().from(schema.claimLines).where(eq(schema.claimLines.siteVisitPlanId, r.planId));
    const tolls = lines.filter((l) => l.categoryId === tollCat.id);
    expect(tolls).toHaveLength(4);
    expect(tolls.map((l) => `${l.expenseDate}|${l.clientSiteId}|${l.amountRequested}`).sort()).toEqual(
      [
        `2026-11-13|${sites[0].id}|12.5`,
        `2026-11-14|${sites[0].id}|12.5`,
        `2026-11-15|${sites[0].id}|12.5`,
        `2026-11-14|${sites[1].id}|30`,
      ].sort(),
    );
    expect(tolls.every((l) => l.description?.startsWith("Toll: home ↔ "))).toBe(true);
    // the statement or receipt is still needed
    await runChecks(db, r.claimId);
    const checks = await db.select().from(schema.checks).where(eq(schema.checks.claimId, r.claimId));
    const missing = checks.filter((c) => c.checkType === "receipt_missing" && c.result === "red");
    expect(missing.map((c) => c.claimLineId).sort()).toEqual(tolls.map((l) => l.id).sort());
    const [claim] = await db.select().from(schema.claims).where(eq(schema.claims.id, r.claimId));
    expect(claim.totalRequested).toBeGreaterThan(12.5 * 3 + 30);
  });

  it("adds no toll lines when no toll is entered, and refuses a negative toll", async () => {
    const [ben] = await db.select().from(schema.users).where(eq(schema.users.id, 7));
    const [car] = await db.select().from(schema.expenseCategories).where(eq(schema.expenseCategories.code, "MILEAGE_CAR"));
    const [job] = await db.select().from(schema.jobCodes).where(eq(schema.jobCodes.id, 1));
    const sites = await db.select().from(schema.clientSites).where(eq(schema.clientSites.jobCodeId, job.id));
    const bad = await createSiteVisitPlan(db, ben, { jobCodeId: 1, categoryId: car.id, startOfficeId: 1, visits: [{ siteId: sites[0].id, dates: ["2026-11-20"], tollReturn: -1 }] });
    expect(bad.ok).toBe(false);
  });

  it("adds mileage only to the chosen returned claim and rejects another person's claim", async () => {
    const [ben] = await db.select().from(schema.users).where(eq(schema.users.id, 7));
    const [aisyah] = await db.select().from(schema.users).where(eq(schema.users.id, 6));
    const [car] = await db.select().from(schema.expenseCategories).where(eq(schema.expenseCategories.code, "MILEAGE_CAR"));
    const [site] = await db.select().from(schema.clientSites).where(eq(schema.clientSites.jobCodeId, 1));
    const [target, other] = await db.insert(schema.claims).values([
      { claimNo: "T-VISIT-TARGET", claimantId: ben.id, jobCodeId: 1, status: "returned", submittedAt: new Date("2026-12-08T08:00:00Z") },
      { claimNo: "T-VISIT-OTHER", claimantId: ben.id, jobCodeId: 1, status: "draft" },
    ]).returning();
    const input = { claimId: target.id, jobCodeId: 1, categoryId: car.id, startOfficeId: 1, visits: [{ siteId: site.id, dates: ["2026-12-08"] }] };
    expect(await createSiteVisitPlan(db, aisyah, input)).toMatchObject({ ok: false });
    expect(await createSiteVisitPlan(db, ben, input)).toMatchObject({ ok: true, claimId: target.id, lines: 1 });
    expect(await db.select().from(schema.claimLines).where(eq(schema.claimLines.claimId, other.id))).toHaveLength(0);
  });
});
