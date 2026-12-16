import { redirect } from "next/navigation";
import { KeyRound, LogOut } from "lucide-react";
import { getDb } from "@/db";
import { getPasswordChangeUser, getSessionUser } from "@/lib/auth";
import { MIN_PASSWORD_LENGTH } from "@/lib/login/password";
import { getOrganisation, logoUrl } from "@/lib/organisation";
import { safeNext } from "@/lib/safe-next";
import { AuthCard } from "@/components/AuthCard";
import { Button, Field, Input, LinkButton, Notice } from "@/components/ui";
import { signOutAction } from "../login/actions";
import { changeOwnPasswordAction, setOwnPasswordAction } from "./actions";

/**
 * Two ways in:
 * - forced (only when REQUIRE_PASSWORD_CHANGE=true): shown straight after signing in with a starting password; nothing else opens until it is done.
 * - voluntary (default): the "Change password" button in the top bar; needs the current password and can be cancelled.
 */
export default async function SetPasswordPage({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const { error, next: nextRaw } = await searchParams;
  const next = safeNext(nextRaw);
  const forcedUser = await getPasswordChangeUser();
  const user = forcedUser ?? (await getSessionUser());
  if (!user) redirect("/login");
  const voluntary = !forcedUser;
  const db = await getDb();
  const org = await getOrganisation(db);
  return (
    <AuthCard logo={logoUrl(org)} companyName={org.companyName}>
      <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-brand-50 text-brand-600">
        <KeyRound className="h-5 w-5" aria-hidden="true" />
      </div>
      <h1 className="text-xl font-semibold tracking-tight text-slate-900">{voluntary ? "Change your password" : "Set your own password"}</h1>
      <p className="mt-1 text-sm text-slate-500">
        Signed in as <span className="font-medium text-slate-700">{user.name}</span>
        {user.username ? <> ({user.username})</> : null}. {voluntary ? "Optional: your current password keeps working if you do nothing." : "Replace your starting password before you continue."}
      </p>
      {error ? (
        <div className="-mb-2 mt-5">
          <Notice tone="error">{error}</Notice>
        </div>
      ) : null}
      <form action={voluntary ? changeOwnPasswordAction : setOwnPasswordAction} className="mt-6 space-y-4">
        <input type="hidden" name="next" value={next} />
        {voluntary ? (
          <Field label="Current password">
            <Input name="current" type="password" required autoComplete="current-password" autoFocus className="h-10" />
          </Field>
        ) : null}
        <Field label="New password" hint={`At least ${MIN_PASSWORD_LENGTH} characters, and not the same as your starting password.`}>
          <Input name="password" type="password" required minLength={MIN_PASSWORD_LENGTH} autoComplete="new-password" autoFocus={!voluntary} className="h-10" />
        </Field>
        <Field label="New password again">
          <Input name="confirm" type="password" required minLength={MIN_PASSWORD_LENGTH} autoComplete="new-password" className="h-10" />
        </Field>
        <Button type="submit" size="lg" className="h-11 w-full">
          {voluntary ? "Save new password" : "Save password and continue"}
        </Button>
      </form>
      {voluntary ? (
        <div className="mt-4 flex justify-center">
          <LinkButton href={next} variant="ghost" size="sm">
            Cancel
          </LinkButton>
        </div>
      ) : (
        <form action={signOutAction} className="mt-4 flex justify-center">
          <Button type="submit" variant="ghost" size="sm" icon={LogOut}>
            Not you? Sign out
          </Button>
        </form>
      )}
    </AuthCard>
  );
}
