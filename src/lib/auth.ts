import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users, type User } from "@/db/schema";
import crypto from "node:crypto";
import { serverSecret } from "./server-secret";
import { sessionState } from "./login/password-login";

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

function verify(token: string): { id: number; issued: number } | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [id, issued, mac] = parts;
  const expected = crypto.createHmac("sha256", secret()).update(`${id}.${issued}`).digest("base64url");
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const issuedMs = parseInt(issued, 36);
  if (!Number.isFinite(issuedMs) || Date.now() - issuedMs > MAX_AGE_MS) return null;
  const n = Number(id);
  return Number.isInteger(n) ? { id: n, issued: issuedMs } : null;
}

/**
 * Developer-only "sign in as" picker on /login (sample data). Off unless DEV_LOGIN=true, and never in a
 * production build (next build / next start, the Docker image, start.bat). Everyone else signs in with
 * username + password (src/lib/login) or Microsoft.
 */
export function devLoginEnabled() {
  return process.env.DEV_LOGIN === "true" && process.env.NODE_ENV !== "production";
}

/** The person behind the session cookie and whether they may use the app yet ("pending" = must set a new password). */
async function loadSession(): Promise<{ user: User; state: "ok" | "pending" } | null> {
  const jar = await cookies();
  const raw = jar.get(COOKIE)?.value;
  if (!raw) return null;
  const v = verify(raw);
  if (v === null) return null;
  const db = await getDb();
  const [u] = await db.select().from(users).where(eq(users.id, v.id));
  const state = sessionState(u, v.issued);
  if (state === "invalid") return null;
  return { user: u, state };
}

/** The signed-in person, or null. Also null while they still have to replace their starting password. */
export async function getSessionUser(): Promise<User | null> {
  const s = await loadSession();
  return s && s.state === "ok" ? s.user : null;
}

/** Only for /set-password: the signed-in person who must choose a new password before anything else. */
export async function getPasswordChangeUser(): Promise<User | null> {
  const s = await loadSession();
  return s && s.state === "pending" ? s.user : null;
}

export async function signInAs(userId: number) {
  if (!devLoginEnabled()) throw new Error("Development sign-in is switched off");
  await startSession(userId);
}

/** Start a signed session after the person has been verified (password, Microsoft, or the dev picker). Always a fresh token. */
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
  const s = await loadSession();
  if (!s) redirect("/login");
  if (s.state === "pending") redirect("/set-password");
  return s.user;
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
