import { beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import { eq } from "drizzle-orm";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";
import type { DB } from "@/db";
import { seedIfEmpty } from "@/db/seed";
import { buildEmail } from "./email-template";
import { identityFrom } from "./oidc-claims";
import { processOutbox } from "./mailer";
import { notify } from "@/lib/audit";

describe("email template", () => {
  it("escapes the message and builds a link", () => {
    const e = buildEmail({ name: "Mei Ling Chan", message: "Claim <b>X</b> & more", url: "http://localhost:3000/approvals/5" });
    expect(e.html).toContain("Hi Mei,");
    expect(e.html).toContain("Claim &lt;b&gt;X&lt;/b&gt; &amp; more");
    expect(e.html).toContain('href="http://localhost:3000/approvals/5"');
    expect(e.subject.startsWith("Axcelasia Claims: ")).toBe(true);
  });
});

describe("Microsoft sign-in token checks", () => {
  const base = { nonce: "n1", tid: "tenant-1", preferred_username: "Aisyah.Rahman@Axcelasia.com", name: "Aisyah" };
  it("accepts the right tenant and nonce, lower-cases the email", () => {
    expect(identityFrom(base, "n1", "tenant-1").email).toBe("aisyah.rahman@axcelasia.com");
  });
  it("refuses another organisation", () => {
    expect(() => identityFrom({ ...base, tid: "other" }, "n1", "tenant-1")).toThrow(/organisation/);
  });
  it("refuses a replayed token (wrong nonce)", () => {
    expect(() => identityFrom(base, "n2", "tenant-1")).toThrow(/nonce/);
  });
});

describe("email outbox", () => {
  let db: DB;
  beforeAll(async () => {
    const d = drizzle(new PGlite(), { schema });
    await migrate(d, { migrationsFolder: path.join(process.cwd(), "drizzle") });
    db = d as unknown as DB;
    await seedIfEmpty(db);
  }, 60000);

  it("records emails as not sent when Microsoft 365 is not set up", async () => {
    delete process.env.ENTRA_TENANT_ID;
    await notify(db, 5, "Ben submitted claim CLM-1 for your approval.", "/approvals/1");
    const [m] = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.toUserId, 5));
    expect(m.status).toBe("not_configured");
    expect(m.toAddress).toBe("mei.manager@axcelasia.com");
  });

  it("sends pending emails, retries failures, gives up after 5 attempts", async () => {
    Object.assign(process.env, { ENTRA_TENANT_ID: "t", ENTRA_CLIENT_ID: "c", ENTRA_CLIENT_SECRET: "s", MAIL_SENDER: "claims@axcelasia.com" });
    await notify(db, 6, "Your claim was approved.", "/claims/1");
    await notify(db, 7, "Your claim was returned.", "/claims/2");
    const sentTo: string[] = [];
    const r1 = await processOutbox(db, async (to) => {
      if (to.startsWith("ben")) throw new Error("mailbox busy");
      sentTo.push(to);
    });
    expect(r1).toEqual({ sent: 1, failed: 1 });
    expect(sentTo).toEqual(["aisyah.rahman@axcelasia.com"]);
    for (let i = 0; i < 5; i++) await processOutbox(db, async () => { throw new Error("down"); });
    const [ben] = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.toUserId, 7));
    expect(ben.status).toBe("failed");
    expect(ben.attempts).toBe(5);
    for (const k of ["ENTRA_TENANT_ID", "ENTRA_CLIENT_ID", "ENTRA_CLIENT_SECRET", "MAIL_SENDER"]) delete process.env[k];
  });
});
