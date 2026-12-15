import { parseId } from "@/lib/finance/common";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { categorySubtypes, expenseCategories, glAccounts } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { Badge, Button, Card, Field, Input, PageHeader } from "@/components/ui";
import { SmallInput } from "../../_components/Compact";
import { Flash } from "../../_components/Flash";
import { CategoryForm, GlSelect } from "../_form";
import { saveSubtype } from "../actions";

const COLS = "sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_6rem_4.5rem]";

export default async function CategoryPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }) {
  await requireAdmin();
  const id = parseId((await params).id) ?? 0;
  const sp = await searchParams;
  if (!(id > 0)) notFound();
  const db = await getDb();
  const [cat] = await db.select().from(expenseCategories).where(eq(expenseCategories.id, id));
  if (!cat) notFound();
  const gls = await db.select().from(glAccounts).orderBy(glAccounts.code);
  const subs = await db.select().from(categorySubtypes).where(eq(categorySubtypes.categoryId, id)).orderBy(categorySubtypes.sortOrder, categorySubtypes.id);
  return (
    <>
      <PageHeader
        back={{ href: "/admin/categories", label: "Back to categories" }}
        title={cat.name}
        meta={
          <>
            <span className="num text-slate-500">{cat.code}</span>
            <Badge color={cat.active ? "green" : "gray"} dot>{cat.active ? "Active" : "Inactive"}</Badge>
            <Badge color="gray">{cat.kind === "project" ? "Project expense" : "Staff benefit"}</Badge>
          </>
        }
      />
      <Flash error={sp.error} ok={sp.ok} />
      <CategoryForm cat={cat} gls={gls} />

      <Card
        flush
        title="Sub-types"
        description="Optional, for example subsistence zones. A GL account set on a sub-type is used instead of the category's."
        footer={
          <form action={saveSubtype} className="grid w-full gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
            <input type="hidden" name="categoryId" value={id} />
            <input type="hidden" name="active" value="on" />
            <Field label="New sub-type"><Input name="name" required placeholder="e.g. Zone A" /></Field>
            <Field label="Chargeable GL"><GlSelect name="glChargeableId" gls={gls} /></Field>
            <Field label="Non-chargeable GL"><GlSelect name="glNonChargeableId" gls={gls} /></Field>
            <Button type="submit" variant="secondary">Add sub-type</Button>
          </form>
        }
      >
        {subs.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-500">No sub-types. Add one below if this category needs them.</p>
        ) : (
          <>
            <div className={`hidden gap-3 border-b border-slate-200 bg-slate-50/80 px-5 py-2.5 text-xs font-semibold text-slate-500 sm:grid ${COLS}`}>
              <span>Name</span><span>Chargeable GL</span><span>Non-chargeable GL</span><span>Active</span><span />
            </div>
            <ul className="divide-y divide-slate-100">
              {subs.map((s) => (
                <li key={s.id}>
                  <form action={saveSubtype} className={`grid gap-3 px-5 py-3 sm:items-center ${COLS}`}>
                    <input type="hidden" name="id" value={s.id} />
                    <input type="hidden" name="categoryId" value={id} />
                    <input type="hidden" name="sortOrder" value={s.sortOrder} />
                    <SmallInput name="name" required defaultValue={s.name} aria-label="Sub-type name" className="font-medium" />
                    <GlSelect small name="glChargeableId" gls={gls} value={s.glChargeableId} aria-label={`Chargeable GL for ${s.name}`} />
                    <GlSelect small name="glNonChargeableId" gls={gls} value={s.glNonChargeableId} aria-label={`Non-chargeable GL for ${s.name}`} />
                    <label className="flex items-center gap-2 text-sm text-slate-700">
                      <input type="checkbox" name="active" defaultChecked={s.active} className="h-4 w-4 rounded border-slate-300" /> Active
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
