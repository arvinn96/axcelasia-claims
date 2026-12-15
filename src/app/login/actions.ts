"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { signInAs, signOut, startSession } from "@/lib/auth";
import { requirePasswordChange } from "@/lib/login/password";
import { attemptPasswordLogin, clientIp, loginFailureMessage } from "@/lib/login/password-login";
import { safeNext } from "@/lib/safe-next";

/** Username + password sign-in. A fresh signed session is issued on success. */
export async function passwordSignInAction(formData: FormData) {
  const next = safeNext(formData.get("next"));
  const h = await headers();
  const db = await getDb();
  const r = await attemptPasswordLogin(db, { username: formData.get("username"), password: formData.get("password"), ip: clientIp((n) => h.get(n)) });
  if (!r.ok) {
    const q = new URLSearchParams({ error: loginFailureMessage(r.reason) });
    if (next !== "/") q.set("next", next);
    redirect(`/login?${q.toString()}`);
  }
  await startSession(r.user.id);
  if (r.user.mustChangePassword && requirePasswordChange()) redirect(next !== "/" ? `/set-password?next=${encodeURIComponent(next)}` : "/set-password");
  redirect(next);
}

/** Developer-only picker (DEV_LOGIN=true, not in production builds). signInAs() refuses otherwise. */
export async function signInAction(formData: FormData) {
  await signInAs(Number(formData.get("userId")));
  redirect(safeNext(formData.get("next")));
}

export async function signOutAction() {
  await signOut();
  redirect("/login");
}
