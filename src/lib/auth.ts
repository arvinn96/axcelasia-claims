import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users, type User } from "@/db/schema";
import crypto from "node:crypto";
import { serverSecret } from "./server-secret";

const COOKIE = "claims_session";

/** Session cookies are signed with the server secret (see server-secret.ts) so they cannot be forged. */
const secret = serverSecret;

function sign(userId: number): string {
  const issued = Date.now().toString(36);
  const body = `${userId}.${issued}`;
  const mac = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  return `${body}.${mac}`;
}

const MAX_AGE_MS = 12 * 3600e3; // sign in again every working day

function verify(token: string): number | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [id, issued, mac] = parts;
  const expected = crypto.createHmac("sha256", secret()).update(`${id}.${issued}`).digest("base64url");
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  if (Date.now() - parseInt(issued, 36) > MAX_AGE_MS) return null;
  const n = Number(id);
  return Number.isInteger(n) ? n : null;
}

/**
 * Local development sign-in: the person picks a user on /login.
 * Production replaces this with Microsoft Entra ID single sign-on (DEV_LOGIN=false).
 */
export function devLoginEnabled() {
  if (process.env.DEV_LOGIN === "false") return false;
  // On a hosted deployment (DATABASE_URL set) the picker is off unless explicitly switched on.
  if (process.env.DATABASE_URL && process.env.DEV_LOGIN !== "true") return false;
  // Once Microsoft sign-in is set up, the test list disappears unless explicitly kept on.
  if (process.env.ENTRA_TENANT_ID && process.env.ENTRA_CLIENT_ID && process.env.ENTRA_CLIENT_SECRET && process.env.DEV_LOGIN !== "true") return false;
  return true;
}

export async function getSessionUser(): Promise<User | null> {
  const jar = await cookies();
  const raw = jar.get(COOKIE)?.value;
  if (!raw) return null;
  const id = verify(raw);
  if (id === null) return null;
  const db = await getDb();
  const [u] = await db.select().from(users).where(eq(users.id, id));
  if (!u || !u.active) return null;
  return u;
}

export async function signInAs(userId: number) {
  if (!devLoginEnabled()) throw new Error("Development sign-in is switched off");
  await startSession(userId);
}

/** Start a signed session after the person has been verified (Microsoft sign-in or the local picker). */
export async function startSession(userId: number) {
  const jar = await cookies();
  jar.set(COOKIE, sign(userId), { httpOnly: true, sameSite: "lax", path: "/", maxAge: MAX_AGE_MS / 1000, secure: (process.env.APP_URL ?? "").startsWith("https://") });
}

/** Test helper only: a signed cookie value for scripts (`npx tsx`), never exposed over HTTP. */
export function sessionTokenFor(userId: number): string {
  return sign(userId);
}

export async function signOut() {
  const jar = await cookies();
  jar.delete(COOKIE);
}

/** Use at the top of every page and server action. */
export async function requireUser(): Promise<User> {
  const u = await getSessionUser();
  if (!u) redirect("/login");
  return u;
}

export async function requireAdmin(): Promise<User> {
  const u = await requireUser();
  if (!u.isAdmin) redirect("/forbidden");
  return u;
}

export async function requireFinance(): Promise<User> {
  const u = await requireUser();
  if (!u.isFinance && !u.isAdmin) redirect("/forbidden");
  return u;
}

export async function requirePayroll(): Promise<User> {
  const user = await requireUser();
  if (!user.isPayroll && !user.isAdmin) redirect("/forbidden");
  return user;
}
