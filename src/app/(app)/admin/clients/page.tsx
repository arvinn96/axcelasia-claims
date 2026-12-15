import { eq, ne, sql } from "drizzle-orm";
import { Building, ChevronDown, Plus, Search } from "lucide-react";
import { getDb } from "@/db";
import { clients, jobCodes, streams, users } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { CLIENT_JOB_STREAM_NAME } from "@/lib/admin/client-jobs";
import { getStreamLeadership } from "@/lib/admin/stream-leadership";
import { Badge, Button, Card, Checkbox, Disclosure, EmptyState, Field, Input, LinkButton, PageHeader } from "@/components/ui";
import { Flash } from "../_components/Flash";
import { saveClient, saveStream } from "./actions";
import { StreamFields } from "./_components/StreamFields";

export default async function ClientsPage({ searchParams }: {
  searchParams: Promise<{ error?: string; ok?: string; open?: string; q?: string; legacy?: string }>;
}) {
  await requireAdmin();
  const sp = await searchParams;
  const db = await getDb();
  const [allClients, counts, legacyStreams] = await Promise.all([
    db.select().from(clients).orderBy(clients.name),
    db.select({ clientId: streams.clientId, count: sql<number>`count(*)::int` })
      .from(jobCodes).innerJoin(streams, eq(jobCodes.streamId, streams.id)).groupBy(streams.clientId),
    db.select().from(streams).where(ne(streams.name, CLIENT_JOB_STREAM_NAME)).orderBy(streams.name),
  ]);
  const countsByClient = new Map(counts.map(({ clientId, count }) => [clientId, count]));
  const [leadership, people] = legacyStreams.length ? await Promise.all([
    getStreamLeadership(db, legacyStreams.map((stream) => stream.id)),
    db.select({ id: users.id, name: users.name, title: users.title, active: users.active }).from(users).orderBy(users.name, users.id),
  ]) : [new Map(), []];
  const query = typeof sp.q === "string" ? sp.q.trim() : "";
  const term = query.toLocaleLowerCase();
  const filtered = allClients.filter((c) => c.name.toLocaleLowerCase().includes(term) || c.code.toLocaleLowerCase().includes(term));

  return (
    <>
      <PageHeader title="Clients" subtitle="Set up a client, then create a job code and assign its team." />
      <Flash error={sp.error} ok={sp.ok} />
      <Card id="add-client" title="Add a client" className="scroll-mt-20">
        <form action={saveClient} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(8rem,12rem)_auto] sm:items-end">
          <Field label="Client name" required><Input name="name" required placeholder="e.g. GHI Holdings Berhad" /></Field>
          <Field label="Client code" required><Input name="code" required maxLength={32} placeholder="e.g. GHI" /></Field>
          <Button type="submit" className="justify-self-start">Save client and continue</Button>
        </form>
      </Card>
      {allClients.length ? (
        <Card flush title="Existing clients">
          <form method="get" className="flex flex-wrap items-end gap-2 border-b border-slate-100 px-5 py-4">
            <Field label="Find a client" className="min-w-0 flex-1 basis-48 sm:flex-none">
              <Input type="search" name="q" placeholder="Client name or code" defaultValue={query} />
            </Field>
            <Button type="submit" variant="secondary" icon={Search}>Search</Button>
            {query ? <LinkButton href="/admin/clients" variant="ghost">Clear search</LinkButton> : null}
          </form>
          {filtered.length ? (
            <ul className="divide-y divide-slate-100">
              {filtered.map((client) => {
                const jobCount = countsByClient.get(client.id) ?? 0;
                const previousStreams = legacyStreams.filter((stream) => stream.clientId === client.id);
                return (
                  <li key={client.id} className="px-5 py-4">
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="min-w-0 flex-1 basis-48">
                        <div className="break-words text-sm font-semibold text-slate-900">{client.name}</div>
                        <div className="text-xs text-slate-500">
                          <span className="num">{client.code}</span> · {jobCount} {jobCount === 1 ? "job code" : "job codes"}
                        </div>
                      </div>
                      <Badge color={client.active ? "green" : "gray"} dot>{client.active ? "Active" : "Inactive"}</Badge>
                      {client.active ? (
                        <LinkButton href={`/admin/job-codes/new?client=${client.id}`} variant="secondary" size="sm" icon={Plus}>New job code</LinkButton>
                      ) : null}
                    </div>
                    <details open={sp.open === String(client.id)} className="group mt-2">
                      <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-md px-2 py-1 text-sm font-medium text-brand-700 hover:bg-brand-50 [&::-webkit-details-marker]:hidden">
                        Edit client
                        <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden="true" />
                      </summary>
                      <div className="mt-3 space-y-3">
                        <form action={saveClient} className="rounded-lg border border-slate-200 bg-slate-50/50 p-4">
                          <input type="hidden" name="id" value={client.id} />
                          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(8rem,12rem)]">
                            <Field label="Client name" required><Input name="name" required defaultValue={client.name} /></Field>
                            <Field label="Client code" required><Input name="code" required maxLength={32} defaultValue={client.code} /></Field>
                            <div className="sm:col-span-2">
                              <Checkbox name="active" defaultChecked={client.active} label="Active" hint="Only active clients can get new job codes." />
                            </div>
                            <div><Button type="submit" variant="secondary" size="sm">Save client</Button></div>
                          </div>
                        </form>
                        {previousStreams.length ? (
                          <Disclosure summary="Existing stream records" defaultOpen={sp.open === String(client.id) && sp.legacy === "1"}>
                            <ul className="divide-y divide-slate-100">
                              {previousStreams.map((stream) => (
                                <li key={stream.id}>
                                  <form action={saveStream} className="grid gap-3 py-3">
                                    <input type="hidden" name="id" value={stream.id} />
                                    <input type="hidden" name="clientId" value={client.id} />
                                    <input type="hidden" name="q" value={query} />
                                    <StreamFields name={stream.name} leadership={leadership.get(stream.id)} people={people} />
                                    <Button type="submit" variant="secondary" size="sm" className="justify-self-start">Save stream</Button>
                                  </form>
                                </li>
                              ))}
                            </ul>
                          </Disclosure>
                        ) : null}
                      </div>
                    </details>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="p-5"><EmptyState icon={Building} title="No clients match your search">Try another name or code.</EmptyState></div>
          )}
        </Card>
      ) : null}
    </>
  );
}
