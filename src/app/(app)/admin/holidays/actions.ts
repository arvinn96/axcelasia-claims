"use server";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { publicHolidays } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { done, fail, parseForm, reqDate, reqInt, reqStr } from "@/lib/admin/common";
import { HOLIDAY_SCOPES, newHolidays } from "@/lib/admin/holidays";
import { HOLIDAYS_2027 } from "@/lib/admin/holidays-2027";

const BACK = "/admin/holidays";

export async function addHoliday(fd: FormData) {
  const admin = await requireAdmin();
  const v = parseForm(
    z.object({ date: reqDate("Date"), name: reqStr("Name").max(120, "Name is too long"), scope: z.enum(HOLIDAY_SCOPES, { error: "Choose where it applies" }) }),
    fd,
    BACK,
  );
  const db = await getDb();
  const same = await db.select().from(publicHolidays).where(eq(publicHolidays.date, v.date));
  if (same.some((h) => h.scope === v.scope && h.name.toLowerCase() === v.name.toLowerCase())) fail(BACK, "That holiday is already in the list.");
  const [row] = await db.insert(publicHolidays).values({ date: v.date, name: v.name, scope: v.scope }).returning();
  await audit(db, admin.id, "public_holiday", row.id, "create", undefined, row);
  revalidatePath(BACK);
  done(BACK, "Holiday added.");
}

export async function deleteHoliday(fd: FormData) {
  const admin = await requireAdmin();
  const v = parseForm(z.object({ id: reqInt("Holiday") }), fd, BACK);
  const db = await getDb();
  const [before] = await db.select().from(publicHolidays).where(eq(publicHolidays.id, v.id));
  if (!before) fail(BACK, "Holiday not found.");
  await db.delete(publicHolidays).where(eq(publicHolidays.id, v.id));
  await audit(db, admin.id, "public_holiday", v.id, "delete", before, undefined);
  revalidatePath(BACK);
  done(BACK, "Holiday deleted.");
}

export async function addMalaysia2027() {
  const admin = await requireAdmin();
  const db = await getDb();
  const fresh = newHolidays(await db.select().from(publicHolidays), HOLIDAYS_2027);
  if (fresh.length) {
    const rows = await db.insert(publicHolidays).values(fresh).returning({ id: publicHolidays.id });
    await audit(db, admin.id, "public_holiday", null, "bulk_add_2027", undefined, { added: rows.length });
  }
  revalidatePath(BACK);
  const skipped = HOLIDAYS_2027.length - fresh.length;
  done(BACK, `${fresh.length} holidays added for 2027${skipped ? `; ${skipped} were already in the list` : ""}.`);
}
