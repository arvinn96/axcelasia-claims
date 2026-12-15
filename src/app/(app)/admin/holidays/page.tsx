import { asc } from "drizzle-orm";
import { CalendarDays, Download, Trash2 } from "lucide-react";
import { getDb } from "@/db";
import { publicHolidays } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { fmtDate, today } from "@/lib/dates";
import { HOLIDAY_SCOPES } from "@/lib/admin/holidays";
import { HOLIDAYS_2027 } from "@/lib/admin/holidays-2027";
import { DateInput } from "@/components/DateInput";
import { Badge, Button, Card, EmptyState, Field, Input, PageHeader, Select, Table, Td } from "@/components/ui";
import { IconConfirmButton } from "../_components/IconConfirmButton";
import { Flash } from "../_components/Flash";
import { addHoliday, addMalaysia2027, deleteHoliday } from "./actions";

const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });

export default async function HolidaysPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = await getDb();
  const rows = await db.select().from(publicHolidays).orderBy(asc(publicHolidays.date), asc(publicHolidays.id));
  const t = today();
  const upcoming = rows.filter((h) => h.date >= t).length;
  return (
    <>
      <PageHeader
        title="Public holidays"
        subtitle="Days that are not working days: approver reminders skip them, and expenses dated on one are flagged."
        back={{ href: "/admin/settings", label: "Back to settings" }}
      />
      <Flash error={sp.error} ok={sp.ok} />

      <form action={addHoliday}>
        <Card
          title="Add a holiday"
          description="Every date here counts as a holiday for everyone, whatever place it is marked for. Only add days that apply to your offices."
          footer={<Button type="submit">Add holiday</Button>}
        >
          <div className="grid gap-4 sm:grid-cols-[11rem_minmax(0,1fr)_14rem]">
            <Field label="Date" required><DateInput name="date" required /></Field>
            <Field label="Name" required><Input name="name" required placeholder="e.g. Hari Raya Aidilfitri" /></Field>
            <Field label="Applies to">
              <Select name="scope" defaultValue="National">
                {HOLIDAY_SCOPES.map((s) => <option key={s} value={s}>{s === "National" ? "National (everywhere)" : s}</option>)}
              </Select>
            </Field>
          </div>
        </Card>
      </form>

      <Card
        flush
        title="Holidays"
        description={rows.length ? `${upcoming} upcoming${rows.length - upcoming ? `, ${rows.length - upcoming} past` : ""}.` : undefined}
        actions={
          <form action={addMalaysia2027}>
            <Button type="submit" variant="secondary" size="sm" icon={Download}>Add Malaysian holidays for 2027</Button>
          </form>
        }
      >
        <details className="group border-b border-slate-100 bg-slate-50/70 text-sm text-slate-600">
          <summary className="cursor-pointer list-none px-5 py-2.5 text-xs font-medium text-slate-500 hover:text-slate-800 [&::-webkit-details-marker]:hidden">
            What the 2027 list adds <span className="text-slate-400 group-open:hidden">›</span>
          </summary>
          <p className="px-5 pb-3 text-[13px]">
            {HOLIDAYS_2027.length} entries: the 2027 national, Selangor and Kuala Lumpur holidays from the Prime Minister&apos;s Department list (Hari Kelepasan Am 2027) that a second source confirmed. Deepavali and Federal Territory Day are left out because their dates were not confirmed; add them yourself. Entries already in the list are skipped.
          </p>
        </details>
        {rows.length === 0 ? (
          <div className="p-5">
            <EmptyState icon={CalendarDays} title="No holidays yet">Add one above, or add the 2027 Malaysian list with the button at the top of this card.</EmptyState>
          </div>
        ) : (
          <Table head={["Date", "Holiday", "Applies to", { label: "", className: "w-px" }]}>
            {rows.map((h) => {
              const past = h.date < t;
              return (
                <tr key={h.id} className={past ? "text-slate-400 [&>td]:align-middle" : "[&>td]:align-middle"}>
                  <Td className="whitespace-nowrap">
                    <span className={past ? "" : "font-medium text-slate-900"}>{fmtDate(h.date)}</span> <span className="text-xs text-slate-400">{weekday(h.date)}</span>
                  </Td>
                  <Td className={past ? "" : "text-slate-700"}>{h.name}{past ? <span className="ml-2 text-xs">(past)</span> : null}</Td>
                  <Td><Badge color={h.scope === "National" ? "blue" : "gray"}>{h.scope}</Badge></Td>
                  <Td className="text-right">
                    <form action={deleteHoliday}>
                      <input type="hidden" name="id" value={h.id} />
                      <IconConfirmButton label={`Delete ${h.name}`} message={`Delete "${h.name}" on ${fmtDate(h.date)}? It will count as a working day again.`}>
                        <Trash2 aria-hidden="true" />
                      </IconConfirmButton>
                    </form>
                  </Td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
    </>
  );
}
