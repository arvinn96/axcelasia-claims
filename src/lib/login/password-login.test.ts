import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";
import type { DB } from "@/db";
import { seedIfEmpty } from "@/db/seed";
import { usernameFromName } from "./username";
import {
  LOCK_AFTER_FAILURES,
  LOCK_MINUTES,
  IP_MAX_FAILURES,
  attemptPasswordLogin,
  resetLoginLimiters,
  resetPassword,
  sessionState,
  setOwnPassword,
  unlockUser,
} from "./password-login";

const SUFFIX = "#test-only-suffix";
process.env.INITIAL_PASSWORD_SUFFIX = SUFFIX;
delete process.env.PASSWORD_LOGIN;

let db: DB;
const byName = async (username: string) => (await db.select().from(schema.users).where(eq(schema.users.username, username)))[0];
const login = (username: string, password: string, ip = "10.0.0.1", now?: Date) => attemptPasswordLogin(db, { username, password, ip }, now);

beforeAll(async () => {
  const d = drizzle(new PGlite(), { schema });
  await migrate(d, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  db = d as unknown as DB;
  await seedIfEmpty(db);
}, 60000);

beforeEach(() => resetLoginLimiters());

describe("usernames", () => {
  it("sample people get usernames from their names", async () => {
    const rows = await db.select({ id: schema.users.id, username: schema.users.username }).from(schema.users).orderBy(schema.users.id);
    expect(rows.map((r) => r.username)).toEqual(["aina", "farid", "dina", "samuel", "mei", "aisyah", "ben", "chandra"]);
  });
  it("the migration backfill gives existing people first-name usernames, with the same clash rule as the code", async () => {
    const sqlText = fs.readFileSync(path.join(process.cwd(), "drizzle", "0006_username_password_login.sql"), "utf8");
    const backfill = sqlText.split("--> statement-breakpoint").find((s) => s.includes("DO $backfill$"))!;
    expect(backfill).toBeTruthy();
    const names = ["Aina Abdullah", "Aina Rahman", "Aina Ramli", "李明", "王", "Pat O Brien", "Pat Ong", "Zoe", "Zoe", "J Smith", "Mary-Jane Lee", "Ben", "O'Brien, Chris"];
    const taken = new Set((await db.select({ u: schema.users.username }).from(schema.users)).map((r) => r.u!));
    const expected = names.map((n) => {
      const u = usernameFromName(n, taken);
      taken.add(u);
      return u;
    });
    expect(expected).toEqual(["aina.a", "aina.r", "aina.r2", "user", "user2", "pat", "pat.o", "zoe", "zoe2", "j.s", "mary-jane", "ben2", "obrien"]);
    const added = await db.insert(schema.users).values(names.map((name) => ({ name }))).returning({ id: schema.users.id });
    await db.execute(backfill);
    const got = await Promise.all(added.map(async (a) => (await db.select().from(schema.users).where(eq(schema.users.id, a.id)))[0].username));
    expect(got).toEqual(expected); // SQL backfill and usernameFromName agree
    expect((await db.select().from(schema.users).where(isNull(schema.users.username))).length).toBe(0);
    // the backfill never touches a username that is already set
    await db.execute(backfill);
    expect((await db.select().from(schema.users).where(eq(schema.users.id, added[0].id)))[0].username).toBe("aina.a");
    // tidy up so later tests see only the sample people
    await db.delete(schema.users).where(inArray(schema.users.id, added.map((a) => a.id)));
  });
});

describe("sign-in with the starting password, then forced change", () => {
  it("accepts username + suffix (username is case-insensitive) and flags a forced change", async () => {
    const r = await login("  Aina ", "aina" + SUFFIX);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.usedStartingPassword).toBe(true);
    expect(r.user.mustChangePassword).toBe(true);
    expect(sessionState(r.user, Date.now())).toBe("pending");
  });
  it("username is case-insensitive: Aina, AINA and aina all find the same person", async () => {
    const ids = new Set<number>();
    for (const typed of ["Aina", "AINA", "aina", " aInA "]) {
      const r = await login(typed, "aina" + SUFFIX);
      expect(r.ok, typed).toBe(true);
      if (r.ok) {
        ids.add(r.user.id);
        expect(r.user.username).toBe("aina"); // stored lowercase
      }
    }
    expect(ids.size).toBe(1);
    // the starting password is the stored lowercase username + suffix, and the password itself stays case-sensitive
    expect(await login("Aina", "Aina" + SUFFIX)).toEqual({ ok: false, reason: "invalid" });
  });
  it("rejects a wrong password and an unknown username with the same reason", async () => {
    expect(await login("aina", "aina")).toEqual({ ok: false, reason: "invalid" });
    expect(await login("nobody.here", "whatever" + SUFFIX)).toEqual({ ok: false, reason: "invalid" });
  });
  it("refuses starting passwords when INITIAL_PASSWORD_SUFFIX is unset (no fallback)", async () => {
    delete process.env.INITIAL_PASSWORD_SUFFIX;
    try {
      expect(await login("ben", "ben")).toEqual({ ok: false, reason: "not_configured" });
      expect(await login("ben", "ben" + SUFFIX)).toEqual({ ok: false, reason: "not_configured" });
    } finally {
      process.env.INITIAL_PASSWORD_SUFFIX = SUFFIX;
    }
  });
  it("set-your-own-password validates, saves only a hash, ends older sessions and is safe to double-submit", async () => {
    const aina = await byName("aina");
    const issuedBefore = Date.now() - 1000;
    expect(await setOwnPassword(db, aina.id, "new pass 123", "new pass 124")).toMatchObject({ ok: false, reason: "invalid" });
    expect(await setOwnPassword(db, aina.id, "aina" + SUFFIX, "aina" + SUFFIX)).toMatchObject({ ok: false, reason: "invalid" });
    const [a, b] = await Promise.all([setOwnPassword(db, aina.id, "new pass 123", "new pass 123"), setOwnPassword(db, aina.id, "new pass 123", "new pass 123")]);
    expect([a.ok, b.ok].filter(Boolean).length).toBe(1); // exactly one saved
    const after = await byName("aina");
    expect(after.passwordHash?.startsWith("scrypt$")).toBe(true);
    expect(after.passwordHash).not.toContain("new pass");
    expect(after.mustChangePassword).toBe(false);
    expect(sessionState(after, issuedBefore)).toBe("invalid");
    expect(sessionState(after, Date.now())).toBe("ok");
    // starting password no longer works; the new one does
    expect(await login("aina", "aina" + SUFFIX)).toEqual({ ok: false, reason: "invalid" });
    const r = await login("aina", "new pass 123");
    expect(r.ok && !r.usedStartingPassword && !r.user.mustChangePassword).toBe(true);
    expect(await setOwnPassword(db, aina.id, "another one 1", "another one 1")).toMatchObject({ ok: false, reason: "not_needed" });
  });
});

describe("lockout and rate limiting", () => {
  it(`locks a username after ${LOCK_AFTER_FAILURES} wrong passwords, even for the right password, until it expires`, async () => {
    for (let i = 1; i < LOCK_AFTER_FAILURES; i++) expect((await login("farid", "wrong-" + i)).ok).toBe(false);
    expect(await login("farid", "wrong-last")).toEqual({ ok: false, reason: "locked" });
    expect(await login("farid", "farid" + SUFFIX)).toEqual({ ok: false, reason: "locked" });
    const later = new Date(Date.now() + (LOCK_MINUTES + 1) * 60_000);
    const r = await login("farid", "farid" + SUFFIX, "10.0.0.1", later);
    expect(r.ok).toBe(true);
    const farid = await byName("farid");
    expect(farid.failedLogins).toBe(0);
    expect(farid.lockedUntil).toBeNull();
    const audits = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entityId, farid.id), eq(schema.auditLog.action, "sign_in_locked")));
    expect(audits.length).toBe(1);
  });
  it("counts simultaneous wrong attempts (no lost updates)", async () => {
    await Promise.all(Array.from({ length: LOCK_AFTER_FAILURES }, (_, i) => login("dina", "bad" + i)));
    expect((await byName("dina")).lockedUntil).not.toBeNull();
    const admin = await byName("aina");
    expect((await unlockUser(db, admin.id, (await byName("dina")).id)).ok).toBe(true);
    expect((await login("dina", "dina" + SUFFIX)).ok).toBe(true);
  });
  it("unknown usernames are 'locked' too after repeated failures (no way to tell who exists)", async () => {
    for (let i = 1; i < LOCK_AFTER_FAILURES; i++) expect(await login("ghost.user", "x" + i)).toEqual({ ok: false, reason: "invalid" });
    expect(await login("ghost.user", "x")).toEqual({ ok: false, reason: "locked" });
  });
  it(`pauses an IP address after ${IP_MAX_FAILURES} failures`, async () => {
    for (let i = 0; i < IP_MAX_FAILURES; i++) await login(`nobody${i}`, "x", "203.0.113.9");
    expect(await login("ben", "ben" + SUFFIX, "203.0.113.9")).toEqual({ ok: false, reason: "rate_limited" });
    expect((await login("ben", "ben" + SUFFIX, "198.51.100.1")).ok).toBe(true);
  }, 60000);
});

describe("administrator reset and switched-off people", () => {
  it("reset goes back to the starting password, forces a change, ends sessions, unlocks, and is audited without secrets", async () => {
    const admin = await byName("aina");
    const chandra = await byName("chandra");
    expect((await login("chandra", "chandra" + SUFFIX)).ok).toBe(true);
    expect((await setOwnPassword(db, chandra.id, "chandra own pw", "chandra own pw")).ok).toBe(true);
    const issued = Date.now() - 5;
    await new Promise((r) => setTimeout(r, 10));
    const r = await resetPassword(db, admin.id, chandra.id);
    expect(r.ok).toBe(true);
    const after = await byName("chandra");
    expect(after.passwordHash).toBeNull();
    expect(after.mustChangePassword).toBe(true);
    expect(sessionState(after, issued)).toBe("invalid");
    expect(await login("chandra", "chandra own pw")).toEqual({ ok: false, reason: "invalid" });
    const again = await login("chandra", "chandra" + SUFFIX);
    expect(again.ok && again.user.mustChangePassword).toBe(true);
    const [a] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entityId, chandra.id), eq(schema.auditLog.action, "password_reset")));
    expect(a.actorId).toBe(admin.id);
    expect(JSON.stringify(a)).not.toMatch(/scrypt|chandra own pw/);
  });
  it("inactive people cannot sign in", async () => {
    const ben = await byName("ben");
    await db.update(schema.users).set({ active: false }).where(eq(schema.users.id, ben.id));
    expect(await login("ben", "ben" + SUFFIX)).toEqual({ ok: false, reason: "invalid" });
    await db.update(schema.users).set({ active: true }).where(eq(schema.users.id, ben.id));
  });
  it("PASSWORD_LOGIN=false switches password sign-in off", async () => {
    process.env.PASSWORD_LOGIN = "false";
    try {
      expect(await login("samuel.wong", "samuel.wong" + SUFFIX)).toEqual({ ok: false, reason: "disabled" });
    } finally {
      delete process.env.PASSWORD_LOGIN;
    }
  });
});
