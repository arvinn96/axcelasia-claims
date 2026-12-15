import "server-only";
import crypto from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { appUrl } from "./config";
import { identityFrom } from "./oidc-claims";

/** Microsoft Entra ID sign-in (OpenID Connect, authorization code flow with PKCE). */
const tenant = () => process.env.ENTRA_TENANT_ID!;
const clientId = () => process.env.ENTRA_CLIENT_ID!;
export const redirectUri = () => `${appUrl()}/auth/callback`;

const b64url = (b: Buffer) => b.toString("base64url");

export function newLoginRequest() {
  const state = b64url(crypto.randomBytes(24));
  const nonce = b64url(crypto.randomBytes(24));
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
  const url = new URL(`https://login.microsoftonline.com/${tenant()}/oauth2/v2.0/authorize`);
  url.search = new URLSearchParams({
    client_id: clientId(),
    response_type: "code",
    redirect_uri: redirectUri(),
    response_mode: "query",
    scope: "openid profile email",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return { url: url.toString(), state, nonce, verifier };
}

export async function exchangeCode(code: string, verifier: string): Promise<string> {
  const res = await fetch(`https://login.microsoftonline.com/${tenant()}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId(),
      client_secret: process.env.ENTRA_CLIENT_SECRET!,
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri(),
      code_verifier: verifier,
      scope: "openid profile email",
    }),
  });
  const j = (await res.json()) as { id_token?: string; error_description?: string };
  if (!res.ok || !j.id_token) throw new Error(j.error_description?.split("\n")[0] ?? "Microsoft did not return a sign-in token.");
  return j.id_token;
}

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

/** Check the token's signature, issuer (your tenant only), audience, expiry and nonce; return the email. */
export async function verifyIdToken(idToken: string, nonce: string): Promise<{ email: string; name: string | null; oid: string | null; groups: string[] | null }> {
  jwks ??= createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${tenant()}/discovery/v2.0/keys`));
  const { payload } = await jwtVerify(idToken, jwks, {
    issuer: `https://login.microsoftonline.com/${tenant()}/v2.0`,
    audience: clientId(),
  });
  return identityFrom(payload, nonce, tenant());
}

