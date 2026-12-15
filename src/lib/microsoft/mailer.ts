import { and, asc, eq, lt } from "drizzle-orm";
import type { DB } from "@/db";
import { emailOutbox } from "@/db/schema";
import { mailConfigured } from "./config";

const MAX_ATTEMPTS = 5;

/** Send one email through Microsoft Graph from the shared mailbox. */
async function sendViaGraph(to: string, subject: string, html: string) {
  const { graphToken } = await import("./token");
  const token = await graphToken();
  const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(process.env.MAIL_SENDER!)}/sendMail`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: { subject, body: { contentType: "HTML", content: html }, toRecipients: [{ emailAddress: { address: to } }] },
      saveToSentItems: false,
    }),
  });
  if (!res.ok) throw new Error(`Microsoft Graph sendMail failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
}

let running = false;

/** Send pending emails. Safe to call often; only one run at a time per process. */
export async function processOutbox(db: DB, send = sendViaGraph): Promise<{ sent: number; failed: number }> {
  if (running || !mailConfigured()) return { sent: 0, failed: 0 };
  running = true;
  let sent = 0;
  let failed = 0;
  try {
    const batch = await db
      .select()
      .from(emailOutbox)
      .where(and(eq(emailOutbox.status, "pending"), lt(emailOutbox.attempts, MAX_ATTEMPTS)))
      .orderBy(asc(emailOutbox.id))
      .limit(25);
    for (const m of batch) {
      try {
        await send(m.toAddress, m.subject, m.html);
        await db.update(emailOutbox).set({ status: "sent", sentAt: new Date(), attempts: m.attempts + 1, lastError: null }).where(eq(emailOutbox.id, m.id));
        sent++;
      } catch (e) {
        const attempts = m.attempts + 1;
        await db
          .update(emailOutbox)
          .set({ attempts, status: attempts >= MAX_ATTEMPTS ? "failed" : "pending", lastError: e instanceof Error ? e.message.slice(0, 500) : String(e) })
          .where(eq(emailOutbox.id, m.id));
        failed++;
      }
    }
  } finally {
    running = false;
  }
  return { sent, failed };
}

/** Ask the mailer to run shortly (after the current transaction has committed). */
export function kickOutbox(getDb: () => Promise<DB>) {
  if (!mailConfigured()) return;
  setTimeout(() => {
    getDb().then((db) => processOutbox(db)).catch(() => {});
  }, 1500).unref?.();
}
