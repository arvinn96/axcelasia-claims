import { Button, Card, Checkbox, Field, Input, LinkButton, Select, Textarea } from "@/components/ui";
import type { User } from "@/db/schema";
import { FormSection } from "../_components/FormSection";
import { saveUser } from "./actions";

export function UserForm({ user, people, offices }: { user?: User; people: Array<{ id: number; name: string }>; offices: Array<{ id: number; name: string }> }) {
  return (
    <form action={saveUser}>
      {user ? <input type="hidden" name="id" value={user.id} /> : null}
      <Card
        flush
        footer={
          <>
            <Button type="submit">{user ? "Save person" : "Create person"}</Button>
            {!user ? <LinkButton href="/admin/users" variant="ghost">Cancel</LinkButton> : null}
          </>
        }
      >
        <FormSection title="Profile" description="How the person appears in the system. They sign in with their username; the email is only needed for Microsoft sign-in and email notifications.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" required><Input name="name" required defaultValue={user?.name ?? ""} /></Field>
            <Field label="Username" required={!!user} hint={`Usually their first name, e.g. aina (capitals do not matter when signing in). ${user ? "" : "Leave blank to use their first name; if someone already has it, the surname's first letter is added (aina.r). "}Their starting password is this username followed by the company suffix, so changing it changes the starting password too.`}>
              <Input name="username" required={!!user} defaultValue={user?.username ?? ""} placeholder="e.g. aina" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
            </Field>
            <Field label="Email" hint="Optional. Needed for Microsoft sign-in and email notifications. Must be unique."><Input name="email" type="email" defaultValue={user?.email ?? ""} placeholder="name@axcelasia.com" /></Field>
            <Field label="Title"><Input name="title" defaultValue={user?.title ?? ""} placeholder="e.g. Senior Consultant" /></Field>
            <Field label="Employee number"><Input name="employeeNo" defaultValue={user?.employeeNo ?? ""} /></Field>
            <Field label="Grade" hint="Used by grade-based policy rules."><Input name="grade" defaultValue={user?.grade ?? ""} /></Field>
          </div>
        </FormSection>
        <FormSection title="Reporting and office" description="The line manager approves staff benefit claims. Mileage starts from the base office.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Reports to">
              <Select name="reportsToId" defaultValue={user?.reportsToId ?? ""}>
                <option value="">Nobody</option>
                {people.filter((p) => p.id !== user?.id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
            <Field label="Base office">
              <Select name="baseOfficeId" defaultValue={user?.baseOfficeId ?? ""}>
                <option value="">None</option>
                {offices.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </Select>
            </Field>
            <Field label="Home address" hint="Only used to check toll routes. Never shown to approvers." className="sm:col-span-2">
              <Textarea name="homeAddress" rows={2} defaultValue={user?.homeAddress ?? ""} />
            </Field>
          </div>
        </FormSection>
        <FormSection title="Access" description="Everyone can make claims. Roles add administration or finance screens.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Checkbox name="isAdmin" defaultChecked={user?.isAdmin ?? false} label="Administrator" hint="Job codes, people, policy, settings." />
            <Checkbox name="isFinance" defaultChecked={user?.isFinance ?? false} label="Finance" hint="Billing, advances and GL export." />
            <Checkbox name="isPayroll" defaultChecked={user?.isPayroll ?? false} label="Payroll" hint="Download reimbursement runs and record claim payments." />
            <Checkbox name="active" defaultChecked={user?.active ?? true} label="Active" hint="Untick to stop the person signing in." />
          </div>
        </FormSection>
      </Card>
    </form>
  );
}
