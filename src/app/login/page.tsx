import { asc, eq } from "drizzle-orm";
import { ChevronRight, FlaskConical, LogIn } from "lucide-react";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { devLoginEnabled } from "@/lib/auth";
import { entraConfigured } from "@/lib/microsoft/config";
import { passwordLoginEnabled } from "@/lib/login/password-login";
import { requirePasswordChange } from "@/lib/login/password";
import { getOrganisation, logoUrl } from "@/lib/organisation";
import { AuthCard } from "@/components/AuthCard";
import { Badge, Button, Field, Input, Notice } from "@/components/ui";
import { passwordSignInAction, signInAction } from "./actions";
import { safeNext } from "@/lib/safe-next";

function MicrosoftLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 21 21" aria-hidden="true">
      <rect x="1" y="1" width="9" height="9" fill="#f25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
      <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
      <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
    </svg>
  );
}

function MicrosoftButton({ next, primary }: { next: string; primary: boolean }) {
  return (
    <a
      href={next !== "/" ? `/auth/microsoft?next=${encodeURIComponent(next)}` : "/auth/microsoft"}
      className={
        primary
          ? "flex h-11 w-full items-center justify-center gap-3 rounded-lg bg-brand-600 px-5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 active:bg-brand-800"
          : "flex h-11 w-full items-center justify-center gap-3 rounded-lg border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-800 shadow-sm transition-colors hover:border-slate-400 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
      }
    >
      <span className="flex h-6 w-6 items-center justify-center rounded bg-white">
        <MicrosoftLogo />
      </span>
      Sign in with Microsoft
    </a>
  );
}

const initials = (name: string) => {
  const p = name.trim().split(/\s+/);
  return ((p[0]?.[0] ?? "") + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase();
};

/**
 * Sign-in. Username + password (until Microsoft sign-in is set up; both can be on together, and
 * PASSWORD_LOGIN=false leaves only Microsoft). The sample-person picker shows only for developers
 * (DEV_LOGIN=true, never in a production build).
 */
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const { error, next: nextRaw } = await searchParams;
  const next = safeNext(nextRaw);
  const ms = entraConfigured();
  const pw = passwordLoginEnabled();
  const dev = devLoginEnabled();
  const db = await getDb();
  const org = await getOrganisation(db);
  const all = dev ? await db.select().from(users).where(eq(users.active, true)).orderBy(asc(users.id)) : [];
  return (
    <AuthCard
      logo={logoUrl(org)}
      companyName={org.companyName}
      below={
        dev ? (
          <section className="mt-8" aria-labelledby="test-sign-in">
            <div className="mb-3 flex items-end justify-between gap-3 px-1">
              <div>
                <h2 id="test-sign-in" className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <FlaskConical className="h-4 w-4 text-amber-600" aria-hidden="true" /> Developer sign-in (sample data)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">Only shown when DEV_LOGIN=true in development. Never on the live system.</p>
              </div>
            </div>
            <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-card">
              {all.map((u) => (
                <li key={u.id}>
                  <form action={signInAction}>
                    <input type="hidden" name="userId" value={u.id} />
                    <input type="hidden" name="next" value={next} />
                    <button className="group flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700" aria-hidden="true">
                        {initials(u.name)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-slate-900">{u.name}</span>
                        <span className="block truncate text-xs text-slate-500">{u.title ?? "Staff"}</span>
                      </span>
                      {u.isAdmin ? <Badge color="purple">Admin</Badge> : null}
                      {u.isFinance ? <Badge color="blue">Finance</Badge> : null}
                      {u.isPayroll ? <Badge color="green">Payroll</Badge> : null}
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 transition-colors group-hover:text-slate-500" aria-hidden="true" />
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </section>
        ) : null
      }
    >
      <h1 className="text-xl font-semibold tracking-tight text-slate-900">Sign in</h1>
      <p className="mt-1 text-sm text-slate-500">
        {pw ? `Use the username and password for your ${org.companyName} Claims account.` : `Use your ${org.companyName} Microsoft 365 account.`}
      </p>
      {error ? (
        <div className="-mb-2 mt-5">
          <Notice tone="error">{error}</Notice>
        </div>
      ) : null}

      {ms ? (
        <div className="mt-6">
          <MicrosoftButton next={next} primary={!pw} />
        </div>
      ) : null}
      {ms && pw ? (
        <div className="my-5 flex items-center gap-3 text-xs text-slate-400" aria-hidden="true">
          <span className="h-px flex-1 bg-slate-200" /> or use your username <span className="h-px flex-1 bg-slate-200" />
        </div>
      ) : null}

      {pw ? (
        <form action={passwordSignInAction} className={ms ? "space-y-4" : "mt-6 space-y-4"}>
          <input type="hidden" name="next" value={next} />
          <Field label="Username">
            <Input name="username" required autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoFocus placeholder="e.g. aina" className="h-10" />
          </Field>
          <Field label="Password">
            <Input name="password" type="password" required autoComplete="current-password" className="h-10" />
          </Field>
          <Button type="submit" size="lg" icon={LogIn} className="h-11 w-full">
            Sign in
          </Button>
          <p className="text-center text-xs leading-relaxed text-slate-500">
            {requirePasswordChange() ? "First time here? Use the starting password your administrator gave you. You will choose your own password straight after." : "Use the username and password your administrator gave you."}
            <br />
            Forgot your password? Ask an administrator to reset it.
          </p>
        </form>
      ) : null}

      {!ms && !pw ? (
        <p className="mt-6 text-sm text-slate-600">No sign-in method is switched on. An administrator needs to set up Microsoft sign-in or turn password sign-in back on (see README).</p>
      ) : null}
    </AuthCard>
  );
}
