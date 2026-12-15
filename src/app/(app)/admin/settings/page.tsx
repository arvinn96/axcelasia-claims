import { desc, eq, gte } from "drizzle-orm";
import { CalendarDays, ChevronDown, History } from "lucide-react";
import { getDb } from "@/db";
import { clients, jobCodes, publicHolidays, settings, users } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { fmtDate, today } from "@/lib/dates";
import { SETTING_DEFAULTS, OVERRIDABLE_SETTINGS, getSetting, type SettingKey } from "@/lib/settings";
import { SETTING_GROUPS, SETTING_INFO, fmtSettingValue, settingUnitLabel } from "@/lib/admin/settings-display";
import { Badge, Button, Card, Disclosure, Field, Input, LinkButton, PageHeader, Select, Table, Td } from "@/components/ui";
import { DateInput } from "@/components/DateInput";
import { Flash } from "../_components/Flash";
import { UnitInput } from "./_components/UnitInput";
import { changeSetting } from "./actions";

const OVERRIDABLE = OVERRIDABLE_SETTINGS;

type Row = { s: typeof settings.$inferSelect; who: string | null };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string; edit?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = await getDb();
  const history: Row[] = await db
    .select({ s: settings, who: users.name })
    .from(settings)
    .leftJoin(users, eq(settings.changedById, users.id))
    .orderBy(desc(settings.effectiveFrom), desc(settings.id));
  const cl = await db.select().from(clients).orderBy(clients.name);
  const jobs = await db.select().from(jobCodes).orderBy(jobCodes.code);
  const clName = new Map(cl.map((c) => [c.id, c.name]));
  const jobName = new Map(jobs.map((j) => [j.id, j.code]));
  const keys = Object.keys(SETTING_DEFAULTS) as SettingKey[];
  const current = new Map<SettingKey, number>();
  for (const k of keys) current.set(k, await getSetting(db, k));
  const t = today();
  const upcomingHolidays = (await db.select({ id: publicHolidays.id }).from(publicHolidays).where(gte(publicHolidays.date, t))).length;

  const scopeLabel = (s: Row["s"]) =>
    s.level === "firm" ? "Whole firm" : s.level === "client" ? (clName.get(s.scopeId ?? 0) ?? `Client ${s.scopeId}`) : (jobName.get(s.scopeId ?? 0) ?? `Job code ${s.scopeId}`);

  /** Facts for one setting row: firm value source, a scheduled firm change, and the client/job overrides. */
  function facts(k: SettingKey) {
    const rows = history.filter((h) => h.s.key === k);
    const firm = rows.filter((r) => r.s.level === "firm");
    const firmNow = firm.find((r) => r.s.effectiveFrom <= t);
    const firmNext = [...firm].reverse().find((r) => r.s.effectiveFrom > t);
    const scopes = new Map<string, Row[]>();
    for (const r of rows.filter((x) => x.s.level !== "firm")) {
      const id = `${r.s.level}:${r.s.scopeId}`;
      scopes.set(id, [...(scopes.get(id) ?? []), r]);
    }
    const overrides = [...scopes.values()].map((list) => {
      const now = list.find((r) => r.s.effectiveFrom <= t);
      const next = [...list].reverse().find((r) => r.s.effectiveFrom > t);
      return { sample: list[0].s, now, next };
    });
    return { rows, firmNow, firmNext, overrides };
  }

  return (
    <>
      <PageHeader title="Settings" subtitle="Firm-wide values used across the system. Every change keeps who made it, when it starts and why." />
      <Flash error={sp.error} ok={sp.ok} />

      <section className="mb-6 flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-white px-5 py-3.5 shadow-card">
        <span className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600 sm:flex">
          <CalendarDays className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1 basis-64">
          <div className="text-sm font-semibold text-slate-900">Public holidays</div>
          <div className="text-sm text-slate-500">
            Not counted as working days for reminders; claims dated on a holiday are flagged. {upcomingHolidays ? `${upcomingHolidays} upcoming.` : "None upcoming."}
          </div>
        </div>
        <LinkButton href="/admin/holidays" size="sm" variant="secondary">Manage holidays</LinkButton>
      </section>

      {SETTING_GROUPS.map((g) => (
        <Card key={g.title} title={g.title} description={g.description} flush>
          <ul className="divide-y divide-slate-100">
            {g.keys.map((k) => {
              const f = facts(k);
              const info = SETTING_INFO[k];
              const overridable = OVERRIDABLE.includes(k);
              const unit = settingUnitLabel(k);
              return (
                <li key={k}>
                  <details className="group" open={sp.edit === k}>
                    <summary className="grid cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 px-5 py-3.5 hover:bg-slate-50/80 sm:grid-cols-[minmax(0,1fr)_10rem_8rem_auto] [&::-webkit-details-marker]:hidden">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900">{info.name}</div>
                        <div className="mt-0.5 text-[13px] leading-snug text-slate-500">{info.help}</div>
                      </div>
                      <div className="text-right sm:order-none">
                        <div className="num text-sm font-semibold text-slate-900">{fmtSettingValue(k, current.get(k)!)}</div>
                        {f.firmNext ? (
                          <div className="text-xs text-amber-700">{fmtSettingValue(k, Number(f.firmNext.s.value))} from {fmtDate(f.firmNext.s.effectiveFrom)}</div>
                        ) : !f.firmNow ? (
                          <div className="text-xs text-slate-400">Built-in default</div>
                        ) : null}
                      </div>
                      <div className="hidden sm:block">
                        {!overridable ? (
                          <span className="text-xs text-slate-400">Whole firm only</span>
                        ) : f.overrides.length ? (
                          <Badge color="blue">{f.overrides.length} {f.overrides.length === 1 ? "override" : "overrides"}</Badge>
                        ) : (
                          <span className="text-xs text-slate-400">No overrides</span>
                        )}
                      </div>
                      <span className="col-span-2 inline-flex h-8 w-[5.5rem] items-center justify-center gap-1 justify-self-start rounded-lg border border-slate-300 bg-white px-3 text-[13px] font-medium text-slate-800 shadow-sm group-open:border-brand-300 group-open:bg-brand-50 group-open:text-brand-700 sm:col-span-1 sm:justify-self-end">
                        <span className="group-open:hidden">Edit</span>
                        <span className="hidden group-open:inline">Close</span>
                        <ChevronDown className="h-4 w-4 text-slate-400 transition-transform group-open:rotate-180" aria-hidden="true" />
                      </span>
                    </summary>

                    <div className="border-t border-slate-100 bg-slate-50/70 px-5 py-5">
                      <div className={overridable ? "grid gap-4 lg:grid-cols-2" : "grid max-w-xl gap-4"}>
                        <form action={changeSetting} className="flex flex-col rounded-lg border border-slate-200 bg-white">
                          <input type="hidden" name="key" value={k} />
                          <div className="border-b border-slate-100 px-4 py-3">
                            <h3 className="text-sm font-semibold text-slate-900">Change the firm value</h3>
                            <p className="text-xs text-slate-500">Applies to everyone without an override. Built-in default: {fmtSettingValue(k, SETTING_DEFAULTS[k])}.</p>
                          </div>
                          <div className="grid flex-1 content-start gap-4 p-4 sm:grid-cols-2">
                            <Field label="New value" required>
                              <UnitInput unit={unit} name="value" type="number" step="any" min={0} required placeholder={String(current.get(k))} />
                            </Field>
                            <Field label="Effective from" required>
                              <DateInput name="effectiveFrom" required defaultValue={t} />
                            </Field>
                            <Field label="Reason" required hint="Kept in the change history." className="sm:col-span-2">
                              <Input name="reason" required placeholder="e.g. Agreed at the partners' meeting" />
                            </Field>
                          </div>
                          <div className="border-t border-slate-100 px-4 py-3">
                            <Button type="submit" size="sm">Save firm value</Button>
                          </div>
                        </form>

                        {overridable ? (
                          <form action={changeSetting} className="flex flex-col rounded-lg border border-slate-200 bg-white">
                            <input type="hidden" name="key" value={k} />
                            <div className="border-b border-slate-100 px-4 py-3">
                              <h3 className="text-sm font-semibold text-slate-900">Override for a client or job code</h3>
                              <p className="text-xs text-slate-500">A job code value wins over a client value, which wins over the firm value.</p>
                            </div>
                            {f.overrides.length ? (
                              <ul className="divide-y divide-slate-100 border-b border-slate-100 text-sm">
                                {f.overrides.map((o) => (
                                  <li key={`${o.sample.level}:${o.sample.scopeId}`} className="flex items-center justify-between gap-3 px-4 py-2">
                                    <span className="min-w-0 truncate">
                                      <span className="text-xs text-slate-500">{o.sample.level === "client" ? "Client" : "Job code"} · </span>
                                      <span className="font-medium text-slate-800">{scopeLabel(o.sample)}</span>
                                    </span>
                                    <span className="num shrink-0 text-right text-slate-800">
                                      {o.now ? fmtSettingValue(k, Number(o.now.s.value)) : <span className="text-slate-400">Not yet</span>}
                                      {o.next ? <span className="ml-2 text-xs text-amber-700">{fmtSettingValue(k, Number(o.next.s.value))} from {fmtDate(o.next.s.effectiveFrom)}</span> : null}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            ) : null}
                            <div className="grid flex-1 content-start gap-4 p-4 sm:grid-cols-2">
                              <Field label="Override for" required className="sm:col-span-2">
                                <Select name="scope" required defaultValue="">
                                  <option value="" disabled>Choose a client or job code</option>
                                  <optgroup label="Clients">{cl.map((c) => <option key={`c${c.id}`} value={`client:${c.id}`}>{c.name}</option>)}</optgroup>
                                  <optgroup label="Job codes">{jobs.map((j) => <option key={`j${j.id}`} value={`job:${j.id}`}>{j.code}: {j.name}</option>)}</optgroup>
                                </Select>
                              </Field>
                              <Field label="Value" required>
                                <UnitInput unit={unit} name="value" type="number" step="any" min={0} required />
                              </Field>
                              <Field label="Effective from" required>
                                <DateInput name="effectiveFrom" required defaultValue={t} />
                              </Field>
                              <Field label="Reason" required className="sm:col-span-2">
                                <Input name="reason" required placeholder="e.g. Agreed in the engagement letter" />
                              </Field>
                            </div>
                            <div className="border-t border-slate-100 px-4 py-3">
                              <Button type="submit" size="sm" variant="secondary">Save override</Button>
                            </div>
                          </form>
                        ) : null}
                      </div>

                      <Disclosure
                        className="mt-4"
                        summary={
                          <span className="inline-flex items-center gap-2">
                            <History className="h-4 w-4 text-slate-400" aria-hidden="true" /> Change history <span className="num text-slate-400">{f.rows.length}</span>
                          </span>
                        }
                      >
                        <div className="-mx-4 -my-3">
                          <Table head={["Applies to", { label: "Value", align: "right" }, "Effective from", "Changed by", "Reason"]} empty="No changes yet. The built-in default is in use.">
                            {f.rows.map(({ s, who }) => (
                              <tr key={s.id}>
                                <Td>{s.level === "firm" ? "Whole firm" : <>{scopeLabel(s)} <span className="text-xs text-slate-400">{s.level === "client" ? "client" : "job code"}</span></>}</Td>
                                <Td num>{fmtSettingValue(k, Number(s.value))}</Td>
                                <Td className="whitespace-nowrap">{fmtDate(s.effectiveFrom)}</Td>
                                <Td className="whitespace-nowrap">{who ?? "System"}<div className="text-xs text-slate-400">{fmtDate(s.createdAt)}</div></Td>
                                <Td className="text-slate-600">{s.reason ?? "–"}</Td>
                              </tr>
                            ))}
                          </Table>
                        </div>
                      </Disclosure>
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        </Card>
      ))}
    </>
  );
}
