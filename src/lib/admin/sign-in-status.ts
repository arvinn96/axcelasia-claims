import type { User } from "@/db/schema";
import type { BadgeColor } from "@/components/ui";

/** Plain-words sign-in status of a person for Admin → People. */
export function signInStatus(u: Pick<User, "username" | "passwordHash" | "mustChangePassword" | "lockedUntil">, now: Date = new Date()): { label: string; color: BadgeColor; detail: string } {
  if (u.lockedUntil && u.lockedUntil.getTime() > now.getTime()) {
    const mins = Math.max(1, Math.ceil((u.lockedUntil.getTime() - now.getTime()) / 60_000));
    return { label: "Locked", color: "red", detail: `Too many wrong passwords. Unlocks by itself in ${mins} minute${mins === 1 ? "" : "s"}.` };
  }
  if (!u.username) return { label: "No username", color: "amber", detail: "Add a username so this person can sign in." };
  if (!u.passwordHash) return { label: "Starting password", color: "amber", detail: "Has not chosen their own password yet. Signs in with username + the company suffix, then must choose one." };
  if (u.mustChangePassword) return { label: "Must change", color: "amber", detail: "Will be asked to choose a new password at next sign-in." };
  return { label: "Own password", color: "green", detail: "Has chosen their own password." };
}
