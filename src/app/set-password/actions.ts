"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { getPasswordChangeUser, startSession } from "@/lib/auth";
import { setOwnPassword } from "@/lib/login/password-login";
import { safeNext } from "@/lib/safe-next";

/** Replace the starting password with the person's own, then issue a fresh session (older sessions stop working). */
export async function setOwnPasswordAction(formData: FormData) {
  const next = safeNext(formData.get("next"));
  const user = await getPasswordChangeUser();
  if (!user) {
    console.info("[auth] Set-password submitted without a pending password change; sending to the start page.");
    redirect(next);
  }
  const db = await getDb();
  const password = typeof formData.get("password") === "string" ? (formData.get("password") as string) : "";
  const confirm = typeof formData.get("confirm") === "string" ? (formData.get("confirm") as string) : "";
  const r = await setOwnPassword(db, user.id, password, confirm);
  if (!r.ok) {
    if (r.reason === "not_needed") redirect(next);
    const q = new URLSearchParams({ error: r.message });
    if (next !== "/") q.set("next", next);
    redirect(`/set-password?${q.toString()}`);
  }
  await startSession(user.id);
  redirect(next);
}
