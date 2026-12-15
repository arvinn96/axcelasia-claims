import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import type { DB } from "@/db";
import { emailOutbox, notifications, users } from "@/db/schema";
import { appUrl, mailConfigured } from "@/lib/microsoft/config";
import { buildEmail, type EmailAction } from "@/lib/microsoft/email-template";
import { serverSecret } from "@/lib/server-secret";

/**
 * A22: approve / return a claim straight from the notification email.
 * The email carries signed, one-time links to /email-action/<token>. The link only opens a confirmation
 * page; the person must still be signed in as that approver, and permissions are re-checked on the server.
 */
export type EmailActionKind = "approve" | "return";
export type ActionPayload = { c: number; a: number; act: EmailActionKind; exp: number; j: string };

export const ACTION_TOKEN_DAYS = 7;
const DAY_MS = 864e5;

function mac(body: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(body).digest("base64url");
}

/** Sign a token: base64url(JSON payload) + "." + HMAC. Pure (secret and clock are parameters). */
export function signActionToken(p: { claimId: number; approverId: number; action: EmailActionKind }, secret: string, now = Date.now(), jti = crypto.randomBytes(16).toString("hex")): string {
  const payload: ActionPayload = { c: p.claimId, a: p.approverId, act: p.action, exp: now + ACTION_TOKEN_DAYS * DAY_MS, j: jti };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${mac(body, secret)}`;
}

export type TokenCheck =
  | { ok: true; payload: ActionPayload }
  | { ok: false; reason: "invalid" }
  | { ok: false; reason: "expired"; payload: ActionPayload };

export function verifyActionToken(token: string, secret: string, now = Date.now()): TokenCheck {
  const parts = typeof token === "string" ? token.split(".") : [];
  if (parts.length !== 2) return { ok: false, reason: "invalid" };
  const [body, sig] = parts;
  const expected = mac(body, secret);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, reason: "invalid" };
  let payload: ActionPayload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (!Number.isInteger(payload?.c) || !Number.isInteger(payload?.a) || !["approve", "return"].includes(payload?.act) || typeof payload?.j !== "string" || typeof payload?.exp !== "number")
    return { ok: false, reason: "invalid" };
  if (now > payload.exp) return { ok: false, reason: "expired", payload };
  return { ok: true, payload };
}

/**
 * The Approve and Return buttons for an approval email.
 * CLAIMS MODULE: call this when a claim is submitted / resubmitted, and send with notifyWithActions:
 *   await notifyWithActions(db, id, message, `/approvals/${claimId}`, approverEmailActions({ id: claimId }, id));
 */
export function approverEmailActions(claim: { id: number }, approverId: number): EmailAction[] {
  const secret = serverSecret();
  const link = (action: EmailActionKind) => `${appUrl()}/email-action/${signActionToken({ claimId: claim.id, approverId, action }, secret)}`;
  return [
    { label: "Approve", url: link("approve"), kind: "primary" },
    { label: "Return for correction", url: link("return"), kind: "secondary" },
  ];
}

/** Same as notify() (in-app notification + queued email) but the email also carries extra buttons. */
export async function notifyWithActions(db: DB, userId: number, message: string, link: string | undefined, actions: EmailAction[]) {
  await db.insert(notifications).values({ userId, message, link: link ?? null });
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u || !u.active || !u.email) return;
  const email = buildEmail({ name: u.name, message, url: link ? appUrl() + link : null, actions });
  await db.insert(emailOutbox).values({ toUserId: u.id, toAddress: u.email, ...email, status: mailConfigured() ? "pending" : "not_configured" });
  if (mailConfigured()) {
    try {
      const [{ kickOutbox }, { getDb }] = await Promise.all([import("./microsoft/mailer"), import("@/db")]);
      kickOutbox(getDb);
    } catch {
      /* outside the web server there is nothing to kick */
    }
  }
}
