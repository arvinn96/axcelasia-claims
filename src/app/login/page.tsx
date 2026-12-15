import { asc, eq } from "drizzle-orm";
import { ChevronRight, FlaskConical } from "lucide-react";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { devLoginEnabled } from "@/lib/auth";
import { entraConfigured } from "@/lib/microsoft/config";
import { getOrganisation, logoUrl } from "@/lib/organisation";
import { Badge, Notice } from "@/components/ui";
import { signInAction } from "./actions";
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

function MicrosoftButton({ next }: { next: string }) {
  return (
    <a
      href={next !== "/" ? `/auth/microsoft?next=${encodeURIComponent(next)}` : "/auth/microsoft"}
      className="flex h-11 w-full items-center justify-center gap-3 rounded-lg bg-brand-600 px-5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 active:bg-brand-800"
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

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const { error, next: nextRaw } = await searchParams;
  const next = safeNext(nextRaw);
  const ms = entraConfigured();
  const dev = devLoginEnabled();
  const db = await getDb();
  const org = await getOrganisation(db);
  const all = dev ? await db.select().from(users).where(eq(users.active, true)).orderBy(asc(users.id)) : [];
  return (
    <div className="min-h-screen bg-canvas px-4 py-10 sm:py-16">
      <div className="mx-auto w-full max-w-[26rem]">
        <main className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card sm:p-8">
          <div className="mb-7 flex items-center justify-between gap-4 border-b border-slate-100 pb-5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={logoUrl(org)} alt={org.companyName} className="h-auto max-h-10 w-auto max-w-[10rem]" />
            <span className="text-[13px] font-semibold text-slate-500">Expense claims</span>
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Sign in</h1>
          <p className="mt-1 text-sm text-slate-500">Use your {org.companyName} Microsoft 365 account.</p>
          {error ? (
            <div className="-mb-4 mt-5">
              <Notice tone="error">{error}</Notice>
            </div>
          ) : null}
          <div className="mt-6">
            {ms ? (
              <MicrosoftButton next={next} />
            ) : (
              <>
                <div aria-disabled="true" className="flex h-11 w-full cursor-not-allowed items-center justify-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-5 text-sm font-semibold text-slate-400">
                  <span className="flex h-6 w-6 items-center justify-center rounded bg-white opacity-60">
                    <MicrosoftLogo />
                  </span>
                  Sign in with Microsoft
                </div>
                <p className="mt-3 text-center text-xs leading-relaxed text-slate-500">
                  Microsoft sign-in is not set up yet. An administrator adds the Microsoft 365 settings (see README) to switch it on.
                </p>
              </>
            )}
          </div>
        </main>

        {dev ? (
          <section className="mt-8" aria-labelledby="test-sign-in">
            <div className="mb-3 flex items-end justify-between gap-3 px-1">
              <div>
                <h2 id="test-sign-in" className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <FlaskConical className="h-4 w-4 text-amber-600" aria-hidden="true" /> Test sign-in (sample data)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">Sign in as a sample person. Switched off on the live system.</p>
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
        ) : null}
      </div>
    </div>
  );
}
