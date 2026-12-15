import type { JWTPayload } from "jose";

/** Pure part of the check, unit-tested. */
export function identityFrom(payload: JWTPayload & Record<string, unknown>, nonce: string, tenantId: string) {
  if (payload.nonce !== nonce) throw new Error("Sign-in could not be verified (nonce). Please try again.");
  if (payload.tid !== tenantId) throw new Error("This Microsoft account is not from the Axcelasia organisation.");
  const email = String(payload.email ?? payload.preferred_username ?? payload.upn ?? "").trim().toLowerCase();
  if (!email.includes("@")) throw new Error("Your Microsoft account did not provide an email address.");
  const groups = Array.isArray(payload.groups) ? (payload.groups as unknown[]).filter((g): g is string => typeof g === "string") : null;
  return { email, name: typeof payload.name === "string" ? payload.name : null, oid: typeof payload.oid === "string" ? payload.oid : null, groups };
}
