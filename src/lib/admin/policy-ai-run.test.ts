import { beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";
import type { DB } from "@/db";
import { seedIfEmpty } from "@/db/seed";
import { runProposal } from "./policy-ai-run";

describe("runProposal", () => {
  let db: DB;
  beforeAll(async () => {
    const d = drizzle(new PGlite(), { schema });
    await migrate(d, { migrationsFolder: path.join(process.cwd(), "drizzle") });
    db = d as unknown as DB;
    await seedIfEmpty(db);
  }, 60000);

  it("stores proposals as proposed rules with the policy wording, and replaces unreviewed ones", async () => {
    const [cat] = await db.select().from(schema.expenseCategories).where(eq(schema.expenseCategories.active, true));
    const [ver] = await db.insert(schema.policyVersions).values({ versionNo: 99, title: "T", effectiveFrom: "2027-01-01", status: "draft" }).returning();
    const answer = (n: number) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ rules: Array.from({ length: n }, (_, i) => ({ categoryCode: cat.code, ruleType: "cap_per_day", amount: 10 + i, clauseRef: `1.${i}`, sourceText: `Wording ${i}` })) }) }] } }] });
    const r1 = await runProposal(db, ver.id, Buffer.from("%PDF-1.4"), "p.pdf", async () => answer(3));
    expect(r1).toMatchObject({ added: 3, skipped: 0, replaced: 0 });
    const r2 = await runProposal(db, ver.id, Buffer.from("%PDF-1.4"), "p.pdf", async () => answer(2));
    expect(r2).toMatchObject({ added: 2, replaced: 3 });
    const rows = await db.select().from(schema.policyRules).where(and(eq(schema.policyRules.policyVersionId, ver.id), eq(schema.policyRules.proposed, true)));
    expect(rows).toHaveLength(2);
    expect(rows[0].sourceText).toBe("Wording 0");
  });
});
