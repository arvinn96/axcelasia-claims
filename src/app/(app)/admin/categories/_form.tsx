import type { ComponentProps } from "react";
import { Button, Card, Checkbox, Field, Input, LinkButton, Select } from "@/components/ui";
import type { ExpenseCategory } from "@/db/schema";
import { FormSection } from "../_components/FormSection";
import { SmallSelect } from "../_components/Compact";
import { saveCategory } from "./actions";

export type GlOption = { id: number; code: string; name: string; active: boolean };

export function GlSelect({ name, gls, value, small, ...p }: { name: string; gls: GlOption[]; value?: number | null; small?: boolean } & Omit<ComponentProps<"select">, "name" | "value">) {
  const S = small ? SmallSelect : Select;
  return (
    <S name={name} defaultValue={value ?? ""} {...p}>
      <option value="">None</option>
      {gls.filter((g) => g.active || g.id === value).map((g) => <option key={g.id} value={g.id}>{g.code} {g.name}</option>)}
    </S>
  );
}

export function CategoryForm({ cat, gls }: { cat?: ExpenseCategory; gls: GlOption[] }) {
  return (
    <form action={saveCategory}>
      {cat ? <input type="hidden" name="id" value={cat.id} /> : null}
      <Card
        flush
        footer={
          <>
            <Button type="submit">{cat ? "Save category" : "Create category"}</Button>
            {!cat ? <LinkButton href="/admin/categories" variant="ghost">Cancel</LinkButton> : null}
          </>
        }
      >
        <FormSection title="Category" description="Project expenses go to a job code; staff benefits go to the line manager.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" required><Input name="name" required defaultValue={cat?.name ?? ""} placeholder="e.g. Travel" /></Field>
            <Field label="Code" required><Input name="code" required maxLength={40} defaultValue={cat?.code ?? ""} placeholder="e.g. TRAVEL" /></Field>
            <Field label="Kind">
              <Select name="kind" defaultValue={cat?.kind ?? "project"}>
                <option value="project">Project expense</option>
                <option value="benefit">Staff benefit</option>
              </Select>
            </Field>
            <Field label="Claimed as">
              <Select name="unit" defaultValue={cat?.unit ?? "amount"}>
                <option value="amount">Amount (RM)</option>
                <option value="km">Kilometres</option>
                <option value="days">Days</option>
              </Select>
            </Field>
            <Field label="Sort order" hint="Lower numbers appear first in the list staff see."><Input name="sortOrder" type="number" defaultValue={cat?.sortOrder ?? 0} /></Field>
          </div>
        </FormSection>
        <FormSection title="GL accounts" description="Where claim lines in this category post in the journal export. A sub-type's account wins over these.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Chargeable" hint="Billed to a client. Needed for project expenses."><GlSelect name="glChargeableId" gls={gls} value={cat?.glChargeableId} /></Field>
            <Field label="Non-chargeable" hint="Not billed. Always needed."><GlSelect name="glNonChargeableId" gls={gls} value={cat?.glNonChargeableId} /></Field>
          </div>
        </FormSection>
        <FormSection title="Behaviour" description="Checks and special handling for claim lines.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Checkbox name="needsReceipt" defaultChecked={cat?.needsReceipt ?? true} label="Receipt needed" />
            <Checkbox name="isMileage" defaultChecked={cat?.isMileage ?? false} label="Mileage category" hint="Distance checked against client sites." />
            <Checkbox name="isToll" defaultChecked={cat?.isToll ?? false} label="Toll category" hint="Checked against the distance driven." />
            <Checkbox name="active" defaultChecked={cat?.active ?? true} label="Active" hint="Inactive categories cannot be chosen." />
          </div>
        </FormSection>
      </Card>
    </form>
  );
}
