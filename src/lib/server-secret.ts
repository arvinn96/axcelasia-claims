import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

/**
 * The server's own secret, used to sign sign-in sessions and to encrypt API keys stored in the database.
 * Railway: set SESSION_SECRET. Locally: created once in ./data/.session-secret.
 */
export function serverSecret(): string {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const file = path.join(process.cwd(), "data", ".session-secret");
  try {
    return fs.readFileSync(file, "utf8").trim();
  } catch {
    if (process.env.DATABASE_URL) throw new Error("SESSION_SECRET must be set when running against hosted Postgres");
    const s = crypto.randomBytes(32).toString("hex");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, s);
    return s;
  }
}
