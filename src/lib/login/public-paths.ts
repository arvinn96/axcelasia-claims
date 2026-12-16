/**
 * What can be opened without signing in. Everything else needs a session (checked first by src/middleware.ts,
 * then properly by requireUser()/getSessionUser() on the server, which verify the signed cookie).
 */
const PUBLIC_EXACT = new Set(["/login", "/forbidden", "/favicon.ico", "/robots.txt"]);
const PUBLIC_PREFIXES = [
  "/auth/", // Microsoft sign-in start + callback
  "/branding/", // company logo shown on the sign-in page (route + public/branding files)
  "/email-action/", // one-time approval links from emails; the page itself asks the person to sign in
  "/_next/", // Next.js scripts, styles and images
];

export function isPublicPath(pathname: string): boolean {
  if (PUBLIC_EXACT.has(pathname)) return true;
  return PUBLIC_PREFIXES.some((p) => pathname.startsWith(p));
}

/** Shape check only (userId.issued.signature). The signature itself is verified on the server in src/lib/auth.ts. */
export function looksLikeSessionCookie(v: string | undefined): boolean {
  return !!v && /^\d+\.[0-9a-z]+\.[A-Za-z0-9_-]+$/.test(v);
}
