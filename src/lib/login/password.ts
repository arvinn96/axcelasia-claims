import crypto from "node:crypto";

/**
 * Password hashing and the "starting password" rule for username + password sign-in.
 *
 * - Passwords are stored only as a scrypt hash (node:crypto, no extra dependency), with a random salt per password.
 *   Format: scrypt$<N>$<r>$<p>$<salt base64url>$<hash base64url>
 * - A person who has not chosen their own password yet (password_hash is null) signs in with their
 *   starting password: their username followed by INITIAL_PASSWORD_SUFFIX. The suffix is a secret that lives
 *   only in the server's environment (this repository is public), never in code or in the database.
 * - Nothing in this file logs or returns a password.
 */

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 200;

const N = 32768; // 2^15
const R = 8;
const P = 1;
const KEYLEN = 64;
const MAXMEM = 64 * 1024 * 1024;

function scrypt(password: string, salt: Buffer, n: number, r: number, p: number, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password.normalize("NFKC"), salt, keylen, { N: n, r, p, maxmem: MAXMEM }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export async function hashPassword(password: string): Promise<string> {
  if (typeof password !== "string" || password.length === 0) throw new Error("hashPassword: empty password");
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, N, R, P, KEYLEN);
  return ["scrypt", N, R, P, salt.toString("base64url"), key.toString("base64url")].join("$");
}

/** True only when the password matches the stored hash. A malformed stored value is logged and treated as no match. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = typeof stored === "string" ? stored.split("$") : [];
  if (parts.length !== 6 || parts[0] !== "scrypt") {
    console.error("[auth] Stored password hash has an unknown format; treating as no match.");
    return false;
  }
  const [n, r, p] = parts.slice(1, 4).map(Number);
  const salt = Buffer.from(parts[4], "base64url");
  const expected = Buffer.from(parts[5], "base64url");
  if (![n, r, p].every((x) => Number.isInteger(x) && x > 0) || salt.length === 0 || expected.length === 0) {
    console.error("[auth] Stored password hash has invalid parameters; treating as no match.");
    return false;
  }
  if (typeof password !== "string" || password.length === 0 || password.length > MAX_PASSWORD_LENGTH) return false;
  const actual = await scrypt(password, salt, n, r, p, expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

let dummy: Promise<string> | null = null;
/** Spend the same time as a real check when the username does not exist, so response time does not reveal which usernames exist. */
export async function burnPasswordCheck(password: string): Promise<void> {
  dummy ??= hashPassword(crypto.randomBytes(12).toString("hex"));
  await verifyPassword(password || "x", await dummy);
}

/** The secret part of everyone's starting password, from the environment. Null when not set (starting passwords are then refused). */
export function startingPasswordSuffix(): string | null {
  const s = process.env.INITIAL_PASSWORD_SUFFIX;
  return s && s.length > 0 ? s : null;
}

/**
 * REQUIRE_PASSWORD_CHANGE=true makes everyone replace their starting password at first sign-in (and after an administrator reset).
 * Unset or anything else (the default): the starting password is the real password and nobody is forced to change it;
 * people can still change it voluntarily from the user menu.
 */
export function requirePasswordChange(): boolean {
  return (process.env.REQUIRE_PASSWORD_CHANGE ?? "").trim().toLowerCase() === "true";
}

function sameText(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/** Does the typed password equal this person's starting password (username + suffix)? Constant-time comparison. */
export function matchesStartingPassword(username: string, password: string, suffix: string): boolean {
  return sameText(password, username + suffix);
}

/** Why a new password is not acceptable, in plain words; null when it is fine. */
export function newPasswordProblem(password: string, confirm: string, username: string, suffix: string | null): string | null {
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) return `Your new password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Your new password must be at most ${MAX_PASSWORD_LENGTH} characters.`;
  if (password !== confirm) return "The two passwords do not match.";
  if (password.trim().length === 0) return "Your new password cannot be only spaces.";
  if (password.toLowerCase() === username.toLowerCase()) return "Your new password cannot be your username.";
  if (suffix !== null && matchesStartingPassword(username, password, suffix)) return "Choose a password that is different from your starting password.";
  return null;
}
