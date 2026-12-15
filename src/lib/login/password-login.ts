import { and, eq, isNull, sql } from "drizzle-orm";
import type { DB } from "@/db";
import { users, type User } from "@/db/schema";
import { audit } from "@/lib/audit";
import { burnPasswordCheck, hashPassword, matchesStartingPassword, newPasswordProblem, requirePasswordChange, startingPasswordSuffix, verifyPassword } from "./password";
import { createLimiter } from "./rate-limit";
import { normaliseUsername } from "./username";

/**
 * Username + password sign-in, used until Microsoft sign-in is switched on.
 * Pure database logic (no cookies, no redirects) so it can be tested; the server actions in
 * src/app/login/actions.ts and src/app/set-password/actions.ts call these and then start the session.
 */

export const LOCK_AFTER_FAILURES = 5; // wrong passwords in a row before a username is locked
export const LOCK_MINUTES = 15;
export const IP_MAX_FAILURES = 30; // failed attempts from one IP address ...
export const IP_WINDOW_MS = 15 * 60_000; // ... within this window, before that address is paused

const ipFailures = createLimiter({ max: IP_MAX_FAILURES, windowMs: IP_WINDOW_MS });
const unknownUserFailures = createLimiter({ max: LOCK_AFTER_FAILURES, windowMs: LOCK_MINUTES * 60_000 });

/** For tests only. */
export function resetLoginLimiters() {
  ipFailures.clear();
  unknownUserFailures.clear();
}

/** PASSWORD_LOGIN=false switches username + password sign-in off (for example once Microsoft sign-in is live). */
export function passwordLoginEnabled(): boolean {
  return process.env.PASSWORD_LOGIN !== "false";
}

/** Fields never written to the audit log or shown on screen. */
export function withoutSecrets<T extends Partial<User>>(u: T) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { passwordHash, sessionsValidAfter, failedLogins, lockedUntil, ...rest } = u;
  return rest;
}

/** Best guess of the visitor's IP address behind Railway's proxy (x-real-ip, else the first x-forwarded-for entry). */
export function clientIp(header: (name: string) => string | null | undefined): string {
  const real = header("x-real-ip")?.trim();
  if (real) return real;
  const fwd = header("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || "unknown";
}

export type LoginFailure = "invalid" | "locked" | "rate_limited" | "not_configured" | "disabled";
export type LoginResult = { ok: true; user: User; usedStartingPassword: boolean } | { ok: false; reason: LoginFailure };

/** What the sign-in page says. Deliberately the same for a wrong username and a wrong password. */
export function loginFailureMessage(reason: LoginFailure): string {
  switch (reason) {
    case "locked":
    case "rate_limited":
      return `Too many attempts. Wait ${LOCK_MINUTES} minutes and try again, or ask an administrator to unlock your account.`;
    case "disabled":
      return "Username and password sign-in is switched off. Use Microsoft sign-in.";
    default:
      return "Username or password is incorrect.";
  }
}

export async function attemptPasswordLogin(
  db: DB,
  input: { username: unknown; password: unknown; ip: string },
  now: Date = new Date(),
): Promise<LoginResult> {
  if (!passwordLoginEnabled()) {
    console.warn("[auth] Password sign-in refused: PASSWORD_LOGIN=false.");
    return { ok: false, reason: "disabled" };
  }
  const t = now.getTime();
  if (ipFailures.blocked(input.ip, t)) {
    console.warn(`[auth] Password sign-in refused: too many failed attempts from IP ${input.ip}.`);
    return { ok: false, reason: "rate_limited" };
  }
  const username = normaliseUsername(input.username);
  const password = typeof input.password === "string" ? input.password : "";
  if (!username || !password) {
    console.warn("[auth] Password sign-in refused: username or password left empty.");
    return { ok: false, reason: "invalid" };
  }
  const safeName = username.slice(0, 64).replace(/[^a-z0-9._-]/g, "?");

  const [u] = await db.select().from(users).where(eq(users.username, username));
  if (!u || !u.active) {
    await burnPasswordCheck(password);
    ipFailures.record(input.ip, t);
    unknownUserFailures.record(username, t);
    console.warn(`[auth] Password sign-in failed: no active person with username "${safeName}".`);
    return { ok: false, reason: unknownUserFailures.blocked(username, t) ? "locked" : "invalid" };
  }
  if (u.lockedUntil && u.lockedUntil.getTime() > t) {
    console.warn(`[auth] Password sign-in refused: username "${safeName}" is locked until ${u.lockedUntil.toISOString()}.`);
    return { ok: false, reason: "locked" };
  }

  let ok: boolean;
  let usedStartingPassword = false;
  if (u.passwordHash) {
    ok = await verifyPassword(password, u.passwordHash);
  } else {
    const suffix = startingPasswordSuffix();
    if (!suffix) {
      console.error(
        `[auth] Password sign-in refused for "${safeName}": this person has not set their own password yet, and INITIAL_PASSWORD_SUFFIX is not set on the server, so their starting password cannot be checked. Set INITIAL_PASSWORD_SUFFIX (see .env.example).`,
      );
      return { ok: false, reason: "not_configured" };
    }
    ok = matchesStartingPassword(u.username!, password, suffix);
    usedStartingPassword = ok;
  }

  if (!ok) {
    ipFailures.record(input.ip, t);
    const lockUntil = new Date(t + LOCK_MINUTES * 60_000);
    // One statement, so two wrong attempts at the same moment both count.
    const [row] = await db
      .update(users)
      .set({
        failedLogins: sql`case when ${users.failedLogins} + 1 >= ${LOCK_AFTER_FAILURES} then 0 else ${users.failedLogins} + 1 end`,
        lockedUntil: sql`case when ${users.failedLogins} + 1 >= ${LOCK_AFTER_FAILURES} then ${lockUntil.toISOString()}::timestamptz else ${users.lockedUntil} end`,
      })
      .where(eq(users.id, u.id))
      .returning({ lockedUntil: users.lockedUntil });
    if (!row) {
      console.warn(`[auth] Password sign-in failed for "${safeName}" and the person no longer exists.`);
      return { ok: false, reason: "invalid" };
    }
    if (row.lockedUntil && row.lockedUntil.getTime() > t) {
      console.warn(`[auth] Username "${safeName}" locked for ${LOCK_MINUTES} minutes after ${LOCK_AFTER_FAILURES} wrong passwords.`);
      await audit(db, null, "user", u.id, "sign_in_locked", undefined, { lockedUntil: row.lockedUntil, failedAttempts: LOCK_AFTER_FAILURES });
      return { ok: false, reason: "locked" };
    }
    console.warn(`[auth] Password sign-in failed: wrong password for "${safeName}".`);
    return { ok: false, reason: "invalid" };
  }

  const [after] = await db
    .update(users)
    // Forced change only when REQUIRE_PASSWORD_CHANGE=true; otherwise the starting password is simply the password.
    .set({ failedLogins: 0, lockedUntil: null, ...(usedStartingPassword ? { mustChangePassword: requirePasswordChange() } : {}) })
    .where(and(eq(users.id, u.id), eq(users.active, true)))
    .returning();
  if (!after) {
    console.warn(`[auth] Password sign-in for "${safeName}" stopped: the person was removed or switched off meanwhile.`);
    return { ok: false, reason: "invalid" };
  }
  unknownUserFailures.reset(username);
  await audit(db, u.id, "user", u.id, "sign_in_password", undefined, { startingPassword: usedStartingPassword });
  return { ok: true, user: after, usedStartingPassword };
}

/**
 * Is a session (issued at issuedMs) still good for this person? "pending" = must choose a new password first.
 * Only possible while REQUIRE_PASSWORD_CHANGE=true; with the switch off a leftover flag in the database is ignored.
 */
export function sessionState(u: Pick<User, "active" | "mustChangePassword" | "sessionsValidAfter"> | undefined | null, issuedMs: number): "ok" | "pending" | "invalid" {
  if (!u || !u.active) return "invalid";
  if (u.sessionsValidAfter && issuedMs < u.sessionsValidAfter.getTime()) return "invalid";
  return u.mustChangePassword && requirePasswordChange() ? "pending" : "ok";
}

export type SetPasswordResult = { ok: true } | { ok: false; reason: "not_needed" | "invalid"; message: string };

/** First sign-in (or after a reset): the person replaces the starting password with their own. Safe to double-submit. */
export async function setOwnPassword(db: DB, userId: number, password: string, confirm: string, now: Date = new Date()): Promise<SetPasswordResult> {
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u || !u.active) return { ok: false, reason: "invalid", message: "Your account is not active." };
  if (!u.mustChangePassword) {
    console.info(`[auth] Set-password skipped for user ${userId}: no change is pending (already saved).`);
    return { ok: false, reason: "not_needed", message: "Your password is already set." };
  }
  const suffix = startingPasswordSuffix();
  if (!suffix) console.warn("[auth] INITIAL_PASSWORD_SUFFIX is not set; cannot check that the new password differs from the starting password.");
  const problem = newPasswordProblem(password, confirm, u.username ?? "", suffix);
  if (problem) return { ok: false, reason: "invalid", message: problem };
  const hash = await hashPassword(password);
  const [row] = await db
    .update(users)
    .set({ passwordHash: hash, mustChangePassword: false, passwordChangedAt: now, sessionsValidAfter: now, failedLogins: 0, lockedUntil: null })
    .where(and(eq(users.id, userId), eq(users.mustChangePassword, true)))
    .returning({ id: users.id });
  if (!row) {
    console.info(`[auth] Set-password for user ${userId} not applied: another request already saved it.`);
    return { ok: false, reason: "not_needed", message: "Your password is already set." };
  }
  await audit(db, userId, "user", userId, "password_set", undefined, { at: now });
  return { ok: true };
}

/**
 * A signed-in person changes their password by choice (not forced). Needs their current password (their starting password
 * counts while they have not chosen one). Ends their other sessions. Safe to double-submit: only one write can match.
 */
export async function changeOwnPassword(db: DB, userId: number, current: string, password: string, confirm: string, now: Date = new Date()): Promise<SetPasswordResult> {
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u || !u.active) return { ok: false, reason: "invalid", message: "Your account is not active." };
  const suffix = startingPasswordSuffix();
  let currentOk = false;
  if (current.length > 0) {
    if (u.passwordHash) currentOk = await verifyPassword(current, u.passwordHash);
    else if (suffix && u.username) currentOk = matchesStartingPassword(u.username, current, suffix);
    else console.warn(`[auth] Change-password for user ${userId}: no own password yet and INITIAL_PASSWORD_SUFFIX is not set, so the current password cannot be checked.`);
  }
  if (!currentOk) {
    console.warn(`[auth] Change-password refused for user ${userId}: current password was wrong or empty.`);
    return { ok: false, reason: "invalid", message: "Your current password is not correct." };
  }
  const problem = newPasswordProblem(password, confirm, u.username ?? "", suffix);
  if (problem) return { ok: false, reason: "invalid", message: problem };
  const hash = await hashPassword(password);
  const same = u.passwordHash ? eq(users.passwordHash, u.passwordHash) : isNull(users.passwordHash);
  const [row] = await db
    .update(users)
    .set({ passwordHash: hash, mustChangePassword: false, passwordChangedAt: now, sessionsValidAfter: now, failedLogins: 0, lockedUntil: null })
    .where(and(eq(users.id, userId), eq(users.active, true), same))
    .returning({ id: users.id });
  if (!row) {
    console.info(`[auth] Change-password for user ${userId} not applied: the password changed meanwhile (double-submit or another session).`);
    return { ok: false, reason: "not_needed", message: "Your password was just changed. If that was not you, ask an administrator to reset it." };
  }
  await audit(db, userId, "user", userId, "password_changed", undefined, { at: now, voluntary: true });
  return { ok: true };
}

/** Administrator: back to the starting password (a new one must be chosen at next sign-in only when REQUIRE_PASSWORD_CHANGE=true); signs the person out everywhere and unlocks. */
export async function resetPassword(db: DB, adminId: number, userId: number, now: Date = new Date()): Promise<{ ok: true; user: User } | { ok: false; message: string }> {
  const [before] = await db.select().from(users).where(eq(users.id, userId));
  if (!before) return { ok: false, message: "Person not found." };
  if (!before.username) return { ok: false, message: "Give this person a username first, then reset their password." };
  const [after] = await db
    .update(users)
    .set({ passwordHash: null, mustChangePassword: requirePasswordChange(), sessionsValidAfter: now, failedLogins: 0, lockedUntil: null })
    .where(eq(users.id, userId))
    .returning();
  if (!after) return { ok: false, message: "Person not found." };
  await audit(db, adminId, "user", userId, "password_reset", { ownPassword: !!before.passwordHash, locked: !!before.lockedUntil }, { startingPassword: true, mustChange: requirePasswordChange() });
  return { ok: true, user: after };
}

/** Administrator: clear a lockout without changing the password. */
export async function unlockUser(db: DB, adminId: number, userId: number): Promise<{ ok: boolean; message: string }> {
  const [row] = await db.update(users).set({ failedLogins: 0, lockedUntil: null }).where(eq(users.id, userId)).returning({ id: users.id, username: users.username });
  if (!row) return { ok: false, message: "Person not found." };
  unknownUserFailures.reset(row.username ?? "");
  await audit(db, adminId, "user", userId, "sign_in_unlocked", undefined, undefined);
  return { ok: true, message: "Unlocked. They can try signing in again now." };
}
