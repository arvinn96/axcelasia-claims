"use server";
import { and, eq, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { delegations, offices, users } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { checkbox, done, fail, optDate, optId, optStr, parseForm, reqDate, reqInt, reqStr } from "@/lib/admin/common";
import { requirePasswordChange } from "@/lib/login/password";
import { resetPassword, unlockUser, withoutSecrets } from "@/lib/login/password-login";
import { normaliseUsername, usernameFromName, usernameProblem } from "@/lib/login/username";

/** Postgres unique-constraint error (another request saved the same username/email first). */
function uniqueViolation(e: unknown): string | null {
  const err = e as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  const code = err?.code ?? err?.cause?.code;
  if (code !== "23505") return null;
  return err?.constraint ?? err?.cause?.constraint ?? "unique";
}

const LIST = "/admin/users";

const userSchema = z.object({
  id: optId,
  employeeNo: optStr,
  // Blank is allowed here; a new person then gets their first name as username (below). Editing someone needs one.
  username: z.preprocess(normaliseUsername, z.string()).superRefine((v, ctx) => {
    const p = v === "" ? null : usernameProblem(v);
    if (p) ctx.addIssue({ code: "custom", message: p });
  }),
  email: optStr.refine((v) => v === null || z.email().safeParse(v).success, "Enter a valid email address"),
  name: reqStr("Name"),
  title: optStr,
  grade: optStr,
  isAdmin: checkbox,
  isFinance: checkbox,
  isPayroll: checkbox,
  reportsToId: optId,
  baseOfficeId: optId,
  homeAddress: optStr,
  active: checkbox,
});

export async function saveUser(fd: FormData) {
  const admin = await requireAdmin();
  const rawId = Number(fd.get("id") || 0);
  const back = rawId ? `${LIST}/${rawId}` : `${LIST}/new`;
  const v = parseForm(userSchema, fd, back);
  const db = await getDb();
  const email = v.email ? v.email.toLowerCase() : null;
  if (email) {
    const dup = await db.select({ id: users.id }).from(users).where(v.id ? and(eq(users.email, email), ne(users.id, v.id)) : eq(users.email, email));
    if (dup.length) fail(back, `The email ${email} is already used by another user.`);
  }
  if (v.id && !v.username) fail(back, "Username is required.");
  const dupName = v.username ? await db.select({ id: users.id }).from(users).where(v.id ? and(eq(users.username, v.username), ne(users.id, v.id)) : eq(users.username, v.username)) : [];
  if (dupName.length) fail(back, `The username ${v.username} is already used by another person.`);
  if (v.id && v.reportsToId === v.id) fail(back, "A person cannot report to themselves.");
  if (v.reportsToId) {
    const [boss] = await db.select().from(users).where(eq(users.id, v.reportsToId));
    if (!boss) fail(back, "Line manager not found.");
    // no loops: walk up the chain from the chosen manager
    let cur: number | null = v.reportsToId;
    for (let i = 0; v.id && cur && i < 50; i++) {
      if (cur === v.id) fail(back, "That would create a reporting loop.");
      const [u] = await db.select().from(users).where(eq(users.id, cur));
      cur = u?.reportsToId ?? null;
    }
  }
  if (v.baseOfficeId) {
    const [o] = await db.select().from(offices).where(eq(offices.id, v.baseOfficeId));
    if (!o) fail(back, "Office not found.");
  }
  if (v.id === admin.id && (!v.isAdmin || !v.active)) fail(back, "You cannot remove your own administrator access or deactivate yourself.");
  const autoUsername = !v.username; // new person with the username left blank: first name, see usernameFromName()
  const values = {
    employeeNo: v.employeeNo, username: v.username, email, name: v.name, title: v.title, grade: v.grade, isAdmin: v.isAdmin, isFinance: v.isFinance, isPayroll: v.isPayroll,
    reportsToId: v.reportsToId, baseOfficeId: v.baseOfficeId, homeAddress: v.homeAddress, active: v.active,
  };
  const clash = (e: unknown) => {
    const c = uniqueViolation(e);
    if (!c) throw e;
    fail(back, c.includes("username") ? `The username ${v.username} is already used by another person.` : "That email or username is already used by another person.");
  };
  if (!v.id) {
    let row: typeof users.$inferSelect | undefined;
    // With a generated username two admins creating the same first name at once can pick the same one; the unique index
    // stops the second insert, so look again and retry (a few times) instead of failing.
    for (let attempt = 1; attempt <= 4 && !row; attempt++) {
      if (autoUsername) {
        const rows = await db.select({ username: users.username }).from(users);
        values.username = usernameFromName(v.name, new Set(rows.flatMap((r) => (r.username ? [r.username] : []))));
      }
      try {
        [row] = await db.insert(users).values(values).returning();
      } catch (e) {
        if (autoUsername && attempt < 4 && uniqueViolation(e)?.includes("username")) {
          console.warn(`[users] Generated username "${values.username}" was taken by a concurrent save (attempt ${attempt}); trying the next free one.`);
          continue;
        }
        v.username = values.username;
        clash(e);
      }
    }
    if (!row) fail(back, "The person could not be saved. Please try again.");
    await audit(db, admin.id, "user", row.id, "create", undefined, withoutSecrets(row));
    revalidatePath(LIST);
    done(`${LIST}/${row.id}`, "User created.");
  }
  const [before] = await db.select().from(users).where(eq(users.id, v.id));
  if (!before) fail(LIST, "User not found.");
  let after: typeof users.$inferSelect | undefined;
  try {
    [after] = await db.update(users).set(values).where(eq(users.id, v.id)).returning();
  } catch (e) {
    clash(e);
  }
  if (!after) fail(LIST, "User not found.");
  await audit(db, admin.id, "user", v.id, "update", withoutSecrets(before), withoutSecrets(after));
  revalidatePath(LIST);
  revalidatePath(back);
  done(back, "User saved.");
}

/** Back to the starting password (username + company suffix); a new one must be chosen at next sign-in only when REQUIRE_PASSWORD_CHANGE=true. Signs them out everywhere. */
export async function resetUserPassword(fd: FormData) {
  const admin = await requireAdmin();
  const v = parseForm(z.object({ id: reqInt("Person") }), fd, LIST);
  const back = `${LIST}/${v.id}`;
  const db = await getDb();
  const r = await resetPassword(db, admin.id, v.id);
  if (!r.ok) fail(back, r.message);
  revalidatePath(LIST);
  revalidatePath(back);
  if (v.id === admin.id) done("/login", "Your password was reset. Sign in with your starting password.");
  done(back, `Password reset. ${r.user.name} now signs in with their starting password (username ${r.user.username} + the company suffix)${requirePasswordChange() ? " and must choose a new one" : ""}.`);
}

export async function unlockUserSignIn(fd: FormData) {
  const admin = await requireAdmin();
  const v = parseForm(z.object({ id: reqInt("Person") }), fd, LIST);
  const back = `${LIST}/${v.id}`;
  const db = await getDb();
  const r = await unlockUser(db, admin.id, v.id);
  if (!r.ok) fail(back, r.message);
  revalidatePath(back);
  done(back, r.message);
}

export async function addDelegation(fd: FormData) {
  const admin = await requireAdmin();
  const onBehalf = Number(fd.get("onBehalfOfId"));
  const back = `${LIST}/${onBehalf}`;
  const v = parseForm(z.object({ onBehalfOfId: reqInt("User"), delegateId: reqInt("Delegate"), validFrom: reqDate("Valid from"), validTo: optDate }), fd, back);
  const db = await getDb();
  if (v.delegateId === v.onBehalfOfId) fail(back, "A person cannot be their own delegate.");
  if (v.validTo && v.validTo < v.validFrom) fail(back, "The end date cannot be before the start date.");
  const [d] = await db.select().from(users).where(eq(users.id, v.delegateId));
  const [o] = await db.select().from(users).where(eq(users.id, v.onBehalfOfId));
  if (!d || !o) fail(back, "User not found.");
  const [row] = await db.insert(delegations).values({ delegateId: v.delegateId, onBehalfOfId: v.onBehalfOfId, validFrom: v.validFrom, validTo: v.validTo }).returning();
  await audit(db, admin.id, "delegation", row.id, "create", undefined, row);
  revalidatePath(back);
  done(back, `${d.name} can now submit claims on behalf of ${o.name}.`);
}

export async function removeDelegation(fd: FormData) {
  const admin = await requireAdmin();
  const onBehalf = Number(fd.get("onBehalfOfId"));
  const back = `${LIST}/${onBehalf}`;
  const v = parseForm(z.object({ delegationId: reqInt("Delegation") }), fd, back);
  const db = await getDb();
  const [before] = await db.select().from(delegations).where(and(eq(delegations.id, v.delegationId), eq(delegations.onBehalfOfId, onBehalf)));
  if (!before) fail(back, "Delegation not found.");
  await db.delete(delegations).where(eq(delegations.id, v.delegationId));
  await audit(db, admin.id, "delegation", v.delegationId, "delete", before, undefined);
  revalidatePath(back);
  done(back, "Delegation removed.");
}

export async function saveOffice(fd: FormData) {
  const admin = await requireAdmin();
  const back = `${LIST}/offices`;
  const v = parseForm(z.object({ id: optId, name: reqStr("Office name"), address: reqStr("Address"), isDefault: checkbox }), fd, back);
  const db = await getDb();
  let id = v.id;
  if (!id) {
    const [row] = await db.insert(offices).values({ name: v.name, address: v.address, isDefault: v.isDefault }).returning();
    id = row.id;
    await audit(db, admin.id, "office", id, "create", undefined, row);
  } else {
    const [before] = await db.select().from(offices).where(eq(offices.id, id));
    if (!before) fail(back, "Office not found.");
    const [after] = await db.update(offices).set({ name: v.name, address: v.address, isDefault: v.isDefault }).where(eq(offices.id, id)).returning();
    await audit(db, admin.id, "office", id, "update", before, after);
  }
  if (v.isDefault) {
    const others = await db.select().from(offices).where(and(ne(offices.id, id), eq(offices.isDefault, true)));
    for (const o of others) {
      await db.update(offices).set({ isDefault: false }).where(eq(offices.id, o.id));
      await audit(db, admin.id, "office", o.id, "update", o, { ...o, isDefault: false });
    }
  }
  revalidatePath(back);
  done(back, "Office saved.");
}
