import type { DB } from "@/db";
import { eq } from "drizzle-orm";
import { auditLog, emailOutbox, notifications, users } from "@/db/schema";
import { appUrl, mailConfigured } from "./microsoft/config";
import { buildEmail } from "./microsoft/email-template";

/** Record a change. Call for every change to job codes, teams, policies, settings, approvals, billing and payments. */
export async function audit(
  db: DB,
  actorId: number | null,
  entity: string,
  entityId: number | null,
  action: string,
  before?: unknown,
  after?: unknown,
) {
  await db.insert(auditLog).values({
    actorId,
    entity,
    entityId,
    action,
    before: before === undefined ? null : (JSON.parse(JSON.stringify(before)) as object),
    after: after === undefined ? null : (JSON.parse(JSON.stringify(after)) as object),
  });
}

/**
 * Tell someone something: an in-app notification plus an email (queued in email_outbox in the same
 * transaction, sent from the shared mailbox through Microsoft 365 once that is configured).
 */
export async function notify(db: DB, userId: number, message: string, link?: string) {
  await db.insert(notifications).values({ userId, message, link: link ?? null });
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u || !u.active || !u.email) return;
  const email = buildEmail({ name: u.name, message, url: link ? appUrl() + link : null });
  await db.insert(emailOutbox).values({
    toUserId: u.id,
    toAddress: u.email,
    ...email,
    status: mailConfigured() ? "pending" : "not_configured",
  });
  if (mailConfigured()) {
    // Best effort: send shortly after this change commits. The once-a-minute job sends anything missed.
    try {
      const [{ kickOutbox }, { getDb }] = await Promise.all([import("./microsoft/mailer"), import("@/db")]);
      kickOutbox(getDb);
    } catch {
      /* outside the web server (tests, scripts) there is nothing to kick */
    }
  }
}
