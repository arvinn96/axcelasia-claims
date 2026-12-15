"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { consumedTokens } from "@/db/schema";
import { getSessionUser, signInAs, devLoginEnabled } from "@/lib/auth";
import { verifyActionToken } from "@/lib/email-actions";
import { decideClaimCore } from "@/lib/finance/decide";
import { UserError, str } from "@/lib/finance/common";
import { serverSecret } from "@/lib/server-secret";

/** Confirm the decision from the email link. Same rules as the review page (decideClaimCore). */
export async function confirmEmailAction(formData: FormData) {
  const token = str(formData, "token");
  const here = `/email-action/${encodeURIComponent(token)}`;
  const check = verifyActionToken(token, serverSecret());
  if (!check.ok) redirect(here);
  const p = check.payload;
  const user = await getSessionUser();
  if (!user) redirect(here);
  if (user.id !== p.a) redirect(here);
  const db = await getDb();
  // One use only: claim the token first; give it back if the decision could not be saved so the person can fix and retry.
  const claimed = await db.insert(consumedTokens).values({ jti: p.j }).onConflictDoNothing().returning({ id: consumedTokens.id });
  if (!claimed.length) redirect(here);
  let message: string;
  try {
    message = (await decideClaimCore(db, user, p.c, { action: p.act === "approve" ? "approve" : "return", comment: str(formData, "comment") })).message;
  } catch (e) {
    await db.delete(consumedTokens).where(eq(consumedTokens.id, claimed[0].id));
    if (e instanceof UserError) redirect(`${here}?error=${encodeURIComponent(e.message)}`);
    throw e;
  }
  revalidatePath("/approvals");
  revalidatePath(`/approvals/${p.c}`);
  revalidatePath("/finance");
  redirect(`/approvals?done=${encodeURIComponent(message)}`);
}

/** Local testing only (when the sign-in picker is on): sign in as the person the email was sent to. */
export async function signInForEmailAction(formData: FormData) {
  const token = str(formData, "token");
  const check = verifyActionToken(token, serverSecret());
  if (!check.ok && check.reason === "invalid") redirect("/login");
  if (!devLoginEnabled() || !check.ok) redirect("/login");
  await signInAs(check.payload.a);
  redirect(`/email-action/${encodeURIComponent(token)}`);
}
