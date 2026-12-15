"use server";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { billingRateCards, clients, expenseCategories, jobCodes } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { done, fail, optId, optNum, parseForm, reqDate, reqInt } from "@/lib/admin/common";

const BACK = "/admin/rates";

export async function addRate(fd: FormData) {
  const admin = await requireAdmin();
  const v = parseForm(
    z.object({
      level: z.enum(["firm", "client", "job"], { error: "Choose a level" }),
      clientId: optId,
      jobCodeId: optId,
      categoryId: reqInt("Category"),
      rate: optNum,
      markupPercent: optNum,
      effectiveFrom: reqDate("Effective-from date"),
    }),
    fd,
    BACK,
  );
  const db = await getDb();
  const scopeId = v.level === "client" ? v.clientId : v.level === "job" ? v.jobCodeId : null;
  if (v.level !== "firm" && !scopeId) fail(BACK, `Choose the ${v.level === "client" ? "client" : "job code"} this rate applies to.`);
  if (v.rate != null && v.rate < 0) fail(BACK, "Rate cannot be negative.");
  if ((v.markupPercent ?? 0) < 0) fail(BACK, "Markup cannot be negative.");
  const [cat] = await db.select().from(expenseCategories).where(eq(expenseCategories.id, v.categoryId));
  if (!cat) fail(BACK, "Category not found.");
  if (v.level === "client") {
    const [c] = await db.select().from(clients).where(eq(clients.id, scopeId!));
    if (!c) fail(BACK, "Client not found.");
  }
  if (v.level === "job") {
    const [j] = await db.select().from(jobCodes).where(eq(jobCodes.id, scopeId!));
    if (!j) fail(BACK, "Job code not found.");
  }
  const [row] = await db
    .insert(billingRateCards)
    .values({ level: v.level, scopeId: scopeId, categoryId: v.categoryId, rate: v.rate, markupPercent: v.markupPercent ?? 0, effectiveFrom: v.effectiveFrom })
    .returning();
  await audit(db, admin.id, "billing_rate_card", row.id, "create", undefined, row);
  revalidatePath(BACK);
  done(BACK, "Rate card added.");
}
