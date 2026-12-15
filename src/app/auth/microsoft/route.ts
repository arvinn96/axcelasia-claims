import { NextResponse } from "next/server";
import { entraConfigured, appUrl } from "@/lib/microsoft/config";
import { newLoginRequest } from "@/lib/microsoft/oidc";
import { safeNext } from "@/lib/safe-next";

/** Start Microsoft sign-in: remember state/nonce/PKCE verifier for 10 minutes, then go to Microsoft. */
export async function GET(req: Request) {
  const next = safeNext(new URL(req.url).searchParams.get("next"));
  if (!entraConfigured()) return NextResponse.redirect(`${appUrl()}/login?error=${encodeURIComponent("Microsoft sign-in is not set up yet.")}`);
  const r = newLoginRequest();
  const res = NextResponse.redirect(r.url);
  res.cookies.set("ms_oidc", JSON.stringify({ s: r.state, n: r.nonce, v: r.verifier, next }), {
    httpOnly: true,
    sameSite: "lax",
    path: "/auth",
    maxAge: 600,
    secure: appUrl().startsWith("https://"),
  });
  return res;
}
