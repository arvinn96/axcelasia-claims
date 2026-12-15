import { beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import { eq } from "drizzle-orm";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";
import type { DB } from "@/db";
import { seedIfEmpty } from "@/db/seed";
import { workingDaysBetween } from "./working-days";
import { approverReminders, closeReminders, retentionCleanup } from "./reminders";

describe("working days", () => {
  it("skips weekends and holidays", () => {
    // Fri 4 Dec 2026 -> Thu 10 Dec 2026: Mon 7, Tue 8, Wed 9, Thu 10 = 4; with 8 Dec a holiday = 3
    expect(workingDaysBetween("2026-12-04", "2026-12-10")).toBe(4);
    expect(workingDaysBetween("2026-12-04", "2026-12-10", new Set(["2026-12-08"]))).toBe(3);
  });
});

describe("daily jobs", () => {
  let db: DB;
  beforeAll(async () => {
    process.env.CLAIMS_TODAY = "2026-12-10";
    const d = drizzle(new PGlite(), { schema });
    await migrate(d, { migrationsFolder: path.join(process.cwd(), "drizzle") });
    db = d as unknown as DB;
    await seedIfEmpty(db);
  }, 60000);

  it("reminds members of a job code about to close, once", async () => {
    // ABC-2026-07 closes 30 Dec 2026 (20 days away): set the reminder window to 30 days for that job.
    await db.insert(schema.settings).values({ key: "close_reminder_days", value: 30, level: "job", scopeId: 2, effectiveFrom: "2026-01-01" });
    const first = await closeReminders(db);
    expect(first).toMatch(/^[1-9]\d* close reminders$/);
    expect(await closeReminders(db)).toBe("0 close reminders");
    const n = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, 6));
    expect(n.some((x) => x.message.includes("ABC-2026-07 closes"))).toBe(true);
  });

  it("reminds approvers of a claim waiting too long", async () => {
    // Seeded CLM-2026-00001 was submitted 7 Dec (Mon); 10 Dec is 3 working days later = the default threshold.
    const r = await approverReminders(db);
    expect(r).toMatch(/^[1-9]\d* approver reminders$/);
    expect(await approverReminders(db)).toBe("0 approver reminders");
  });

  it("deletes unused uploads older than the retention period only", async () => {
    const old = new Date(Date.now() - 40 * 864e5);
    await db.insert(schema.attachments).values([
      { uploaderId: 6, fileName: "old.pdf", filePath: "uploads/none-old.pdf", sha256: "a".repeat(64), status: "unsorted", createdAt: old },
      { uploaderId: 6, fileName: "new.pdf", filePath: "uploads/none-new.pdf", sha256: "b".repeat(64), status: "unsorted" },
    ]);
    expect(await retentionCleanup(db)).toBe("1 unused uploads deleted");
    const left = await db.select().from(schema.attachments);
    expect(left.some((a) => a.fileName === "old.pdf")).toBe(false);
    expect(left.some((a) => a.fileName === "new.pdf")).toBe(true);
  });
});
