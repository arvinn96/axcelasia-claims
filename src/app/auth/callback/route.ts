import { NextResponse, type NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getIntegration } from "@/lib/integrations";
import { appUrl } from "@/lib/microsoft/config";
import { exchangeCode, verifyIdToken } from "@/lib/microsoft/oidc";
import { startSession } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { safeNext } from "@/lib/safe-next";

const fail = (msg: string) => NextResponse.redirect(`${appUrl()}/login?error=${encodeURIComponent(msg)}`);

/** Microsoft sends the person back here. Verify everything, then match them to an active user by email. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  if (q.get("error")) return fail(q.get("error_description")?.split("\n")[0] ?? "Microsoft sign-in was cancelled.");
  let saved: { s: string; n: string; v: string; next?: string };
  try {
    saved = JSON.parse(req.cookies.get("ms_oidc")?.value ?? "");
  } catch {
    return fail("Your sign-in took too long. Please try again.");
  }
  if (!q.get("code") || q.get("state") !== saved.s) return fail("Sign-in could not be verified. Please try again.");
  try {
    const idToken = await exchangeCode(q.get("code")!, saved.v);
    const who = await verifyIdToken(idToken, saved.n);
    const db = await getDb();
    const [u] = await db.select().from(users).where(sql`lower(${users.email}) = ${who.email}`);
    if (!u) return fail(`${who.email} is not set up in Axcelasia Claims. Ask an administrator to add you.`);
    if (!u.active) return fail("Your access to Axcelasia Claims has been switched off. Ask an administrator.");
    // Roles from Microsoft groups, when IT has set the group ids (Admin → Integrations) and the token carries groups.
    if (who.groups) {
      const adminGroup = await getIntegration(db, "ENTRA_ADMIN_GROUP_ID");
      const financeGroup = await getIntegration(db, "ENTRA_FINANCE_GROUP_ID");
      const next = {
        isAdmin: adminGroup ? who.groups.includes(adminGroup) : u.isAdmin,
        isFinance: financeGroup ? who.groups.includes(financeGroup) : u.isFinance,
      };
      if (next.isAdmin !== u.isAdmin || next.isFinance !== u.isFinance) {
        await db.update(users).set(next).where(eq(users.id, u.id));
        await audit(db, u.id, "user", u.id, "roles_from_microsoft_groups", { isAdmin: u.isAdmin, isFinance: u.isFinance }, next);
      }
    }
    await startSession(u.id);
    await audit(db, u.id, "user", u.id, "sign_in_microsoft", undefined, { email: who.email });
    const res = NextResponse.redirect(`${appUrl()}${safeNext(saved.next)}`);
    res.cookies.delete({ name: "ms_oidc", path: "/auth" });
    return res;
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Microsoft sign-in failed.");
  }
}
