"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { advances } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { audit, notify } from "@/lib/audit";
import { membershipRole } from "@/lib/jobcodes";
import { rm } from "@/lib/money";
import { LIMITS, parseId } from "@/lib/claims/validate";

export async function requestAdvance(formData: FormData) {
  const user = await requireUser();
  const db = await getDb();
  const fail = (m: string): never => redirect(`/advances?error=${encodeURIComponent(m)}`);
  const managerId = user.reportsToId;
  if (!managerId) return fail("Ask an administrator to set your line manager before requesting an advance.");
  const rawJob = String(formData.get("jobCodeId") ?? "").trim();
  if (rawJob && !parseId(rawJob)) fail("Choose one of your own job codes.");
  const p = z
    .object({ amount: z.coerce.number().positive().max(LIMITS.advanceMax), reason: z.string().trim().min(3).max(LIMITS.reasonMax), jobCodeId: z.number().int().positive().optional() })
    .safeParse({ amount: formData.get("amount"), reason: formData.get("reason") ?? "", jobCodeId: rawJob ? parseId(rawJob) ?? undefined : undefined });
  if (!p.success) return fail(`Enter an amount above zero and up to ${rm(LIMITS.advanceMax)}, and the reason for the advance (up to ${LIMITS.reasonMax} characters).`);
  const { amount, reason, jobCodeId } = p.data;
  if (jobCodeId && !(await membershipRole(db, user.id, jobCodeId))) redirect(`/advances?error=${encodeURIComponent("Choose one of your own job codes.")}`);
  const [adv] = await db.insert(advances).values({ claimantId: user.id, amount, reason, jobCodeId: jobCodeId ?? null, status: "pending" }).returning();
  await notify(db, managerId, `${user.name} asked for an advance of ${rm(amount)}: ${reason}`, `/approvals/advances/${adv.id}`);
  await audit(db, user.id, "advance", adv.id, "request", undefined, adv);
  revalidatePath("/advances");
  redirect(`/advances?notice=${encodeURIComponent("Advance requested. Your line manager has been notified.")}`);
}
