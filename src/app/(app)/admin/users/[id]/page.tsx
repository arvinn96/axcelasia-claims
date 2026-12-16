import { parseId } from "@/lib/finance/common";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { Trash2, Unlock } from "lucide-react";
import { getDb } from "@/db";
import { delegations, offices, users } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { fmtDate, today } from "@/lib/dates";
import { Badge, Button, ButtonRow, Card, Field, KeyValues, Notice, PageHeader, Select, Table, Td } from "@/components/ui";
import { signInStatus } from "@/lib/admin/sign-in-status";
import { requirePasswordChange, startingPasswordSuffix } from "@/lib/login/password";
import { passwordLoginEnabled } from "@/lib/login/password-login";
import { ConfirmButton } from "../../_components/ConfirmButton";
import { DateInput } from "@/components/DateInput";
import { IconConfirmButton } from "../../_components/IconConfirmButton";
import { PersonCell } from "../../_components/Avatar";
import { Flash } from "../../_components/Flash";
import { UserForm } from "../_form";
import { addDelegation, removeDelegation, resetUserPassword, unlockUserSignIn } from "../actions";

function SignInCard({ user, isSelf }: { user: typeof users.$inferSelect; isSelf: boolean }) {
  const s = signInStatus(user);
  const locked = s.label === "Locked";
  const suffixSet = startingPasswordSuffix() !== null;
  const forced = requirePasswordChange();
  return (
    <Card
      title="Sign-in"
      description="Username and password sign-in, used until Microsoft sign-in is switched on. Passwords are stored scrambled and are never shown, not even to administrators."
      footer={
        <ButtonRow>
          {locked ? (
            <form action={unlockUserSignIn}>
              <input type="hidden" name="id" value={user.id} />
              <Button type="submit" variant="secondary" icon={Unlock}>Unlock</Button>
            </form>
          ) : null}
          <form action={resetUserPassword}>
            <input type="hidden" name="id" value={user.id} />
            <ConfirmButton
              variant="danger-outline"
              disabled={!user.username}
              message={
                isSelf
                  ? `Reset your own password? You will be signed out now and must sign in with your starting password${forced ? ", then choose a new one" : ""}.`
                  : `Reset ${user.name}'s password? They go back to their starting password (username + the company suffix), are signed out everywhere${forced ? " and must choose a new password when they next sign in" : ""}.`
              }
            >
              Reset password
            </ConfirmButton>
          </form>
        </ButtonRow>
      }
    >
      {!passwordLoginEnabled() ? <Notice tone="info">Password sign-in is switched off on this server (PASSWORD_LOGIN=false). People sign in with Microsoft.</Notice> : null}
      {passwordLoginEnabled() && !suffixSet ? (
        <Notice tone="warn" title="Starting passwords are switched off">
          The server setting INITIAL_PASSWORD_SUFFIX is not set, so people who have not chosen their own password cannot sign in. Ask IT to set it (see README).
        </Notice>
      ) : null}
      <KeyValues
        cols={3}
        items={[
          { label: "Username", value: user.username ? <span className="font-mono">{user.username}</span> : <span className="text-slate-400">None yet</span> },
          { label: "Password", value: <Badge color={s.color} dot>{s.label}</Badge>, hint: s.detail },
          { label: "Last changed", value: user.passwordChangedAt ? fmtDate(user.passwordChangedAt.toISOString().slice(0, 10)) : <span className="text-slate-400">Never</span> },
        ]}
      />
    </Card>
  );
}

export default async function UserPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }) {
  const admin = await requireAdmin();
  const id = parseId((await params).id) ?? 0;
  const sp = await searchParams;
  if (!(id > 0)) notFound();
  const db = await getDb();
  const [user] = await db.select().from(users).where(eq(users.id, id));
  if (!user) notFound();
  const people = await db.select({ id: users.id, name: users.name, title: users.title }).from(users).orderBy(users.name);
  const offs = await db.select({ id: offices.id, name: offices.name }).from(offices).orderBy(offices.name);
  const dels = await db.select().from(delegations).where(eq(delegations.onBehalfOfId, id)).orderBy(delegations.validFrom);
  const person = new Map(people.map((p) => [p.id, p]));
  const t = today();
  return (
    <>
      <PageHeader
        back={{ href: "/admin/users", label: "Back to people" }}
        title={user.name}
        meta={
          <>
            {user.username ? <span className="font-mono">{user.username}</span> : null}
            {user.email ? <span>{user.email}</span> : null}
            <Badge color={user.active ? "green" : "gray"} dot>{user.active ? "Active" : "Inactive"}</Badge>
            {user.isAdmin ? <Badge color="purple">Admin</Badge> : null}
            {user.isFinance ? <Badge color="blue">Finance</Badge> : null}
                  {user.isPayroll ? <Badge color="green">Payroll</Badge> : null}
          </>
        }
      />
      <Flash error={sp.error} ok={sp.ok} />
      <UserForm user={user} people={people} offices={offs} />
      <SignInCard user={user} isSelf={user.id === admin.id} />

      <Card
        flush
        title="Delegates"
        description={`People who may prepare and submit claims on behalf of ${user.name}, for example while they are away.`}
        footer={
          <form action={addDelegation} className="grid w-full gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_10rem_auto] sm:items-end">
            <input type="hidden" name="onBehalfOfId" value={id} />
            <Field label="Add a delegate">
              <Select name="delegateId" required defaultValue="">
                <option value="" disabled>Choose a person</option>
                {people.filter((p) => p.id !== id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
            <Field label="From"><DateInput name="validFrom" required defaultValue={t} /></Field>
            <Field label="Until (optional)"><DateInput name="validTo" /></Field>
            <Button type="submit" variant="secondary">Add delegate</Button>
          </form>
        }
      >
        <Table head={["Delegate", "Period", "Status", { label: "", className: "w-px" }]} empty="No delegates. Add one below.">
          {dels.map((d) => {
            const p = person.get(d.delegateId);
            const status = d.validFrom > t ? "scheduled" : d.validTo && d.validTo < t ? "ended" : "active";
            return (
              <tr key={d.id} className="[&>td]:align-middle">
                <Td><PersonCell name={p?.name ?? "Unknown"} secondary={p?.title ?? undefined} /></Td>
                <Td className="whitespace-nowrap text-slate-700">
                  {fmtDate(d.validFrom)} – {d.validTo ? fmtDate(d.validTo) : <span className="text-slate-500">no end date</span>}
                </Td>
                <Td>
                  <Badge color={status === "active" ? "green" : status === "scheduled" ? "blue" : "gray"} dot>
                    {status === "active" ? "Active" : status === "scheduled" ? "Starts later" : "Ended"}
                  </Badge>
                </Td>
                <Td className="text-right">
                  <form action={removeDelegation}>
                    <input type="hidden" name="onBehalfOfId" value={id} />
                    <input type="hidden" name="delegationId" value={d.id} />
                    <IconConfirmButton label={`Remove ${p?.name ?? "this person"} as a delegate`} message={`Remove ${p?.name ?? "this person"} as a delegate? They will no longer be able to submit claims for ${user.name}.`}>
                      <Trash2 aria-hidden="true" />
                    </IconConfirmButton>
                  </form>
                </Td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </>
  );
}
