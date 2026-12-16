"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { emailOutbox } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { notify, audit } from "@/lib/audit";
import { processOutbox } from "@/lib/microsoft/mailer";

export async function sendTestEmail() {
  const user = await requireAdmin();
  if (!user.email) {
    console.info("[emails] Test email skipped: the signed-in administrator has no email address.");
    redirect(`/admin/emails?done=${encodeURIComponent("You have no email address on your profile (Admin → People), so no test email was sent.")}`);
  }
  const db = await getDb();
  await notify(db, user.id, "This is a test email from Axcelasia Claims. If you can read it, email notifications are working.", "/admin/emails");
  await audit(db, user.id, "email", null, "test");
  const r = await processOutbox(db);
  revalidatePath("/admin/emails");
  redirect(`/admin/emails?done=${encodeURIComponent(`Test email queued to ${user.email}. Sent now: ${r.sent}, failed: ${r.failed}.`)}`);
}

export async function sendNow() {
  await requireAdmin();
  const db = await getDb();
  const r = await processOutbox(db);
  revalidatePath("/admin/emails");
  redirect(`/admin/emails?done=${encodeURIComponent(`Sent ${r.sent}, failed ${r.failed}.`)}`);
}

export async function retryFailed() {
  const user = await requireAdmin();
  const db = await getDb();
  const rows = await db.update(emailOutbox).set({ status: "pending", attempts: 0 }).where(eq(emailOutbox.status, "failed")).returning({ id: emailOutbox.id });
  await audit(db, user.id, "email", null, "retry_failed", undefined, { count: rows.length });
  revalidatePath("/admin/emails");
  redirect(`/admin/emails?done=${encodeURIComponent(`${rows.length} failed emails will be tried again.`)}`);
}
