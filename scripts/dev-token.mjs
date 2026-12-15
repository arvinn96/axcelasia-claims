// Prints a signed session cookie for local testing: node scripts/dev-token.mjs <userId>
// Usage with curl: curl -b "claims_session=$(node scripts/dev-token.mjs 6)" localhost:3000/claims
import crypto from "node:crypto";
import fs from "node:fs";
const id = Number(process.argv[2]);
const secret = process.env.SESSION_SECRET ?? fs.readFileSync((process.env.PGLITE_DIR ? "data" : "data") + "/.session-secret", "utf8").trim();
const body = `${id}.${Date.now().toString(36)}`;
process.stdout.write(`${body}.${crypto.createHmac("sha256", secret).update(body).digest("base64url")}`);
