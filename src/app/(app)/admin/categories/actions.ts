"use server";
import { and, eq, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb, type DB } from "@/db";
import { categorySubtypes, expenseCategories, glAccounts } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { checkbox, done, fail, optId, optInt, parseForm, reqInt, reqStr } from "@/lib/admin/common";

const LIST = "/admin/categories";

/** Every GL account chosen must exist and be active. */
async function checkGl(db: DB, ids: Array<number | null>, back: string) {
  for (const id of ids) {
    if (!id) continue;
    const [g] = await db.select().from(glAccounts).where(eq(glAccounts.id, id));
    if (!g) fail(back, "The chosen GL account does not exist.");
    if (!g.active) fail(back, `GL account ${g.code} is inactive. Choose an active account.`);
  }
}

const catSchema = z.object({
  id: optId,
  code: reqStr("Code").max(40, "Code is too long"),
  name: reqStr("Name"),
  kind: z.enum(["project", "benefit"], { error: "Choose a kind" }),
  unit: z.enum(["amount", "km", "days"], { error: "Choose a unit" }),
  needsReceipt: checkbox,
  isMileage: checkbox,
  isToll: checkbox,
  active: checkbox,
  glChargeableId: optId,
  glNonChargeableId: optId,
  sortOrder: optInt,
});

export async function saveCategory(fd: FormData) {
  const admin = await requireAdmin();
  const rawId = Number(fd.get("id") || 0);
  const back = rawId ? `${LIST}/${rawId}` : `${LIST}/new`;
  const v = parseForm(catSchema, fd, back);
  const db = await getDb();
  await checkGl(db, [v.glChargeableId, v.glNonChargeableId], back);
  const dup = await db.select({ id: expenseCategories.id }).from(expenseCategories).where(v.id ? and(eq(expenseCategories.code, v.code), ne(expenseCategories.id, v.id)) : eq(expenseCategories.code, v.code));
  if (dup.length) fail(back, `Category code ${v.code} is already in use.`);
  const values = {
    code: v.code, name: v.name, kind: v.kind, unit: v.unit, needsReceipt: v.needsReceipt, isMileage: v.isMileage, isToll: v.isToll,
    active: v.active, glChargeableId: v.glChargeableId, glNonChargeableId: v.glNonChargeableId, sortOrder: v.sortOrder ?? 0,
  };
  if (!v.id) {
    const [row] = await db.insert(expenseCategories).values(values).returning();
    await audit(db, admin.id, "category", row.id, "create", undefined, row);
    revalidatePath(LIST);
    done(`${LIST}/${row.id}`, "Category created.");
  }
  const [before] = await db.select().from(expenseCategories).where(eq(expenseCategories.id, v.id));
  if (!before) fail(LIST, "Category not found.");
  const [after] = await db.update(expenseCategories).set(values).where(eq(expenseCategories.id, v.id)).returning();
  await audit(db, admin.id, "category", v.id, "update", before, after);
  revalidatePath(LIST);
  done(back, "Category saved.");
}

export async function saveSubtype(fd: FormData) {
  const admin = await requireAdmin();
  const cid = Number(fd.get("categoryId"));
  const back = `${LIST}/${cid}`;
  const v = parseForm(
    z.object({ id: optId, categoryId: reqInt("Category"), name: reqStr("Sub-type name"), glChargeableId: optId, glNonChargeableId: optId, active: checkbox, sortOrder: optInt }),
    fd,
    back,
  );
  const db = await getDb();
  const [cat] = await db.select().from(expenseCategories).where(eq(expenseCategories.id, v.categoryId));
  if (!cat) fail(LIST, "Category not found.");
  await checkGl(db, [v.glChargeableId, v.glNonChargeableId], back);
  const values = { name: v.name, glChargeableId: v.glChargeableId, glNonChargeableId: v.glNonChargeableId, active: v.active, sortOrder: v.sortOrder ?? 0 };
  if (!v.id) {
    const [row] = await db.insert(categorySubtypes).values({ ...values, categoryId: v.categoryId }).returning();
    await audit(db, admin.id, "category_subtype", row.id, "create", undefined, row);
    revalidatePath(back);
    done(back, "Sub-type added.");
  }
  const [before] = await db.select().from(categorySubtypes).where(and(eq(categorySubtypes.id, v.id), eq(categorySubtypes.categoryId, v.categoryId)));
  if (!before) fail(back, "Sub-type not found.");
  const [after] = await db.update(categorySubtypes).set(values).where(eq(categorySubtypes.id, v.id)).returning();
  await audit(db, admin.id, "category_subtype", v.id, "update", before, after);
  revalidatePath(back);
  done(back, "Sub-type saved.");
}

export async function saveGl(fd: FormData) {
  const admin = await requireAdmin();
  const back = `${LIST}/gl`;
  const v = parseForm(z.object({ id: optId, code: reqStr("GL code").max(32, "GL code is too long"), name: reqStr("GL name"), active: checkbox }), fd, back);
  const db = await getDb();
  const dup = await db.select({ id: glAccounts.id }).from(glAccounts).where(v.id ? and(eq(glAccounts.code, v.code), ne(glAccounts.id, v.id)) : eq(glAccounts.code, v.code));
  if (dup.length) fail(back, `GL code ${v.code} is already in use.`);
  if (!v.id) {
    const [row] = await db.insert(glAccounts).values({ code: v.code, name: v.name, active: v.active }).returning();
    await audit(db, admin.id, "gl_account", row.id, "create", undefined, row);
    revalidatePath(LIST);
    done(back, "GL account added.");
  }
  const [before] = await db.select().from(glAccounts).where(eq(glAccounts.id, v.id));
  if (!before) fail(back, "GL account not found.");
  const [after] = await db.update(glAccounts).set({ code: v.code, name: v.name, active: v.active }).where(eq(glAccounts.id, v.id)).returning();
  await audit(db, admin.id, "gl_account", v.id, "update", before, after);
  revalidatePath(LIST);
  done(back, "GL account saved.");
}
