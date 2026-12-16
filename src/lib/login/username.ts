/** Usernames for username + password sign-in: lowercase letters, numbers, dots, dashes, underscores. */

export const USERNAME_MAX = 64;
const USERNAME_RE = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;

export function normaliseUsername(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

/** Plain-words problem with a (normalised) username, or null when it is fine. */
export function usernameProblem(username: string): string | null {
  if (username.length < 2) return "The username must be at least 2 characters.";
  if (username.length > USERNAME_MAX) return `The username must be at most ${USERNAME_MAX} characters.`;
  if (!USERNAME_RE.test(username)) return "Use only lowercase letters, numbers, dots, dashes or underscores, starting and ending with a letter or number.";
  return null;
}

/** First word of the name, lowercased and cut down to a-z, 0-9, dash and underscore (no leading/trailing dash or underscore). */
export function firstNameOf(name: string): string {
  const first = name.trim().toLowerCase().split(/\s+/)[0] ?? "";
  return first.replace(/[^a-z0-9_-]/g, "").replace(/^[-_]+|[-_]+$/g, "").slice(0, 50);
}

/** First letter or digit of the last word of the name ("" when the name is a single word). */
function surnameInitial(name: string): string {
  const words = name.trim().toLowerCase().split(/\s+/);
  if (words.length < 2) return "";
  return words[words.length - 1].replace(/[^a-z0-9]/g, "").slice(0, 1);
}

/**
 * Default username for a person: their FIRST NAME in lowercase ("Aina Abdullah" -> "aina", "Farid Hassan" -> "farid").
 * `taken` = usernames already in use (lowercase). On a clash the later person gets the first name + "." + the first
 * letter of their surname ("aina.r"); if that is taken too (or there is no surname) a number is added ("aina.r2", "aina2").
 * A name with no usable letters falls back to "user", "user2", ... A first name shorter than 2 characters is treated
 * as already taken, so it gets the surname letter ("J Smith" -> "j.s").
 * Mirrors the backfill in drizzle/0006_username_password_login.sql.
 */
export function usernameFromName(name: string, taken: ReadonlySet<string> = new Set()): string {
  const base = firstNameOf(name);
  if (!base) return firstFree("user", taken, true);
  if (base.length >= 2 && !taken.has(base)) return base;
  const initial = surnameInitial(name);
  return firstFree(initial ? `${base}.${initial}` : base, taken, base.length >= 2 || !!initial);
}

/** `stem` if allowed and free, otherwise stem2, stem3, ... */
function firstFree(stem: string, taken: ReadonlySet<string>, stemOk: boolean): string {
  if (stemOk && stem.length >= 2 && !taken.has(stem)) return stem;
  for (let n = 2; ; n++) {
    const c = stem + n;
    if (!taken.has(c)) return c;
  }
}
