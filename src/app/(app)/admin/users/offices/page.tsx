import { Building2 } from "lucide-react";
import { getDb } from "@/db";
import { offices } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { Badge, Button, Card, EmptyState, Field, Input, PageHeader } from "@/components/ui";
import { SmallInput } from "../../_components/Compact";
import { Flash } from "../../_components/Flash";
import { saveOffice } from "../actions";

export default async function OfficesPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = await getDb();
  const offs = await db.select().from(offices).orderBy(offices.id);
  return (
    <>
      <PageHeader title="Offices" subtitle="Mileage is measured from the office a person starts from. Client site distances use the default office." back={{ href: "/admin/users", label: "Back to people" }} />
      <Flash error={sp.error} ok={sp.ok} />
      <Card
        flush
        title="Offices"
        description="Change a name or address and press Save on that row."
        footer={
          <form action={saveOffice} className="grid w-full gap-3 sm:grid-cols-[14rem_minmax(0,1fr)_auto_auto] sm:items-end">
            <Field label="New office"><Input name="name" required placeholder="e.g. Penang office" /></Field>
            <Field label="Address"><Input name="address" required placeholder="Street, postcode, city" /></Field>
            <label className="flex h-9 items-center gap-2 text-sm text-slate-700"><input type="checkbox" name="isDefault" className="h-4 w-4 rounded border-slate-300" /> Default</label>
            <Button type="submit" variant="secondary">Add office</Button>
          </form>
        }
      >
        {offs.length === 0 ? (
          <div className="p-5"><EmptyState icon={Building2} title="No offices yet">Add the office people usually start from. Distances to client sites are measured from the default office.</EmptyState></div>
        ) : (
          <>
            <div className="hidden grid-cols-[14rem_minmax(0,1fr)_7rem_5rem] gap-3 border-b border-slate-200 bg-slate-50/80 px-5 py-2.5 text-xs font-semibold text-slate-500 sm:grid">
              <span>Name</span><span>Address</span><span>Default</span><span />
            </div>
            <ul className="divide-y divide-slate-100">
              {offs.map((o) => (
                <li key={o.id}>
                  <form action={saveOffice} className="grid gap-3 px-5 py-3 sm:grid-cols-[14rem_minmax(0,1fr)_7rem_5rem] sm:items-center">
                    <input type="hidden" name="id" value={o.id} />
                    <SmallInput name="name" required defaultValue={o.name} aria-label="Office name" className="font-medium" />
                    <SmallInput name="address" required defaultValue={o.address} aria-label={`Address of ${o.name}`} />
                    <label className="flex items-center gap-2 text-sm text-slate-700">
                      <input type="checkbox" name="isDefault" defaultChecked={o.isDefault} className="h-4 w-4 rounded border-slate-300" />
                      {o.isDefault ? <Badge color="blue">Default</Badge> : <span className="text-slate-500">Default</span>}
                    </label>
                    <Button type="submit" variant="secondary" size="sm">Save</Button>
                  </form>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
    </>
  );
}
