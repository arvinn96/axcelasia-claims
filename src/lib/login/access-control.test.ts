import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { isPublicPath, looksLikeSessionCookie } from "./public-paths";

/**
 * Access control: nothing is reachable without signing in, except the sign-in page, Microsoft sign-in,
 * the logo, one-time email links and static assets. Checked two ways:
 * 1. the middleware allow-list (isPublicPath), and
 * 2. a scan of the source: every page, route handler and server action checks the session on the server.
 */

const APP = path.join(process.cwd(), "src", "app");
const AUTH_CALL = /\b(requireUser|requireAdmin|requireFinance|requirePayroll|getSessionUser|getPasswordChangeUser)\s*\(/;

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}
const rel = (f: string) => path.relative(APP, f).split(path.sep).join("/");
const all = walk(APP);

/** Split a module into top-level function bodies: name -> source text. */
function functions(src: string): Map<string, { exported: boolean; body: string }> {
  const out = new Map<string, { exported: boolean; body: string }>();
  const re = /^(export\s+)?(?:async\s+)?function\s+(\w+)/gm;
  const marks = [...src.matchAll(re)];
  marks.forEach((m, i) => {
    const end = i + 1 < marks.length ? marks[i + 1].index : src.length;
    out.set(m[2], { exported: !!m[1], body: src.slice(m.index, end) });
  });
  return out;
}

/** Functions that check the session themselves or call a same-file helper that does. */
function guarded(src: string): { fns: Map<string, { exported: boolean; body: string }>; ok: Set<string> } {
  const fns = functions(src);
  const ok = new Set<string>();
  for (let pass = 0; pass < 5; pass++) {
    for (const [name, f] of fns) {
      if (ok.has(name)) continue;
      if (AUTH_CALL.test(f.body) || [...ok].some((h) => new RegExp(`\\b${h}\\s*\\(`).test(f.body.slice(f.body.indexOf("{"))))) ok.add(name);
    }
  }
  return { fns, ok };
}

describe("middleware allow-list", () => {
  it("lets only sign-in, Microsoft sign-in, logo, email links and assets through", () => {
    for (const p of ["/login", "/auth/microsoft", "/auth/callback", "/branding/logo", "/branding/default-logo.jpg", "/email-action/abc", "/_next/static/chunks/x.js", "/forbidden"]) expect(isPublicPath(p), p).toBe(true);
    for (const p of ["/", "/claims", "/claims/5", "/admin/users", "/admin/integrations", "/api/files/1", "/finance/pack", "/set-password", "/loginx", "/login-admin", "/notifications", "/processing/report"]) expect(isPublicPath(p), p).toBe(false);
  });
  it("only accepts well-formed session cookies (the signature is checked on the server)", () => {
    expect(looksLikeSessionCookie(undefined)).toBe(false);
    expect(looksLikeSessionCookie("")).toBe(false);
    expect(looksLikeSessionCookie("6")).toBe(false);
    expect(looksLikeSessionCookie("6.mj2k3l.abc_DEF-123")).toBe(true);
    expect(looksLikeSessionCookie("6.mj2k3l.abc DEF")).toBe(false);
  });
  it("middleware exists and uses the allow-list", () => {
    const mw = fs.readFileSync(path.join(process.cwd(), "src", "middleware.ts"), "utf8");
    expect(mw).toContain("isPublicPath(");
    expect(mw).toContain("looksLikeSessionCookie(");
  });
});

describe("server-side checks in the source", () => {
  it("every signed-in page sits under the (app) layout that calls requireUser, or checks the session itself", () => {
    const layout = fs.readFileSync(path.join(APP, "(app)", "layout.tsx"), "utf8");
    expect(layout).toMatch(/await requireUser\(\)/);
    const PUBLIC_PAGES = new Set(["login/page.tsx", "forbidden/page.tsx"]);
    const outside = all.filter((f) => f.endsWith("page.tsx") && !rel(f).startsWith("(app)/") && !PUBLIC_PAGES.has(rel(f)));
    for (const f of outside) expect(AUTH_CALL.test(fs.readFileSync(f, "utf8")), rel(f)).toBe(true);
  });
  it("every route handler checks the session, except the public ones", () => {
    const PUBLIC_ROUTES = new Set(["auth/callback/route.ts", "auth/microsoft/route.ts", "branding/logo/route.ts"]);
    const routes = all.filter((f) => /route\.tsx?$/.test(f));
    expect(routes.length).toBeGreaterThan(5);
    for (const f of routes) {
      if (PUBLIC_ROUTES.has(rel(f))) continue;
      const { fns, ok } = guarded(fs.readFileSync(f, "utf8"));
      for (const [name, fn] of fns) if (fn.exported && /^(GET|POST|PUT|PATCH|DELETE|HEAD)$/.test(name)) expect(ok.has(name), `${rel(f)} ${name}`).toBe(true);
    }
  });
  it("every server action checks the session, except sign-in/out", () => {
    // Allowed without a session: signing in and out. signInAction and signInForEmailAction go through signInAs(), which refuses unless the dev picker is on.
    const PUBLIC_ACTIONS = new Set(["login/actions.ts#passwordSignInAction", "login/actions.ts#signInAction", "login/actions.ts#signOutAction", "email-action/[token]/actions.ts#signInForEmailAction"]);
    const files = all.filter((f) => {
      if (!/\.tsx?$/.test(f)) return false;
      const head = fs.readFileSync(f, "utf8").slice(0, 200);
      return /^\s*["']use server["']/.test(head);
    });
    expect(files.length).toBeGreaterThan(10);
    const missing: string[] = [];
    for (const f of files) {
      const { fns, ok } = guarded(fs.readFileSync(f, "utf8"));
      for (const [name, fn] of fns) if (fn.exported && !ok.has(name) && !PUBLIC_ACTIONS.has(`${rel(f)}#${name}`)) missing.push(`${rel(f)}#${name}`);
    }
    expect(missing).toEqual([]);
  });
  it("the developer picker can never be on in a production build", () => {
    const auth = fs.readFileSync(path.join(process.cwd(), "src", "lib", "auth.ts"), "utf8");
    expect(auth).toMatch(/DEV_LOGIN === "true" && process\.env\.NODE_ENV !== "production"/);
    expect(auth).toMatch(/if \(!devLoginEnabled\(\)\) throw/);
  });
});
