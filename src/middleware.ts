import { NextResponse, type NextRequest } from "next/server";
import { isPublicPath, looksLikeSessionCookie } from "@/lib/login/public-paths";

/**
 * First line of defence: nothing except the sign-in page, Microsoft sign-in, the logo, email links and
 * Next.js assets is reachable without a session cookie. The cookie's signature, the person's status and
 * "must set a new password" are checked on the server by requireUser()/getSessionUser() (src/lib/auth.ts).
 */
export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (isPublicPath(pathname)) return NextResponse.next();
  if (looksLikeSessionCookie(req.cookies.get("claims_session")?.value)) return NextResponse.next();
  if (pathname.startsWith("/api/")) return new NextResponse("Sign in first", { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
