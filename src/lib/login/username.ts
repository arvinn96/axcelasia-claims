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

/**
 * Default username for a person: their name in lowercase with the words joined by dots
 * ("Aina Abdullah" -> "aina.abdullah", "Mei Ling Chan" -> "mei.ling.chan").
 * Mirrors the backfill in drizzle/0006_username_password_login.sql. Falls back to user<id> (or "user").
 */
export function usernameFromName(name: string, id?: number): string {
  const b = name.toLowerCase().replace(/[^a-z0-9]+/g, ".").slice(0, 50).replace(/^\.+|\.+$/g, "");
  return b || `user${id ?? ""}`;
}
