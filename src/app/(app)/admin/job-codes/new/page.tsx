import { eq } from "drizzle-orm";
import { Building, Plus } from "lucide-react";
import { getDb } from "@/db";
import { clients, users } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { parseId } from "@/lib/finance/common";
import { getSetting } from "@/lib/settings";
import { EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { Flash } from "../../_components/Flash";
import { JobCodeForm } from "../_components/JobCodeForm";

export default async function NewJobCodePage({ searchParams }: {
  searchParams: Promise<{ client?: string; error?: string; ok?: string }>;
}) {
  await requireAdmin();
  const sp = await searchParams;
  const db = await getDb();
  const options = await db.select({ id: clients.id, name: clients.name, code: clients.code })
    .from(clients).where(eq(clients.active, true)).orderBy(clients.name);
  const requestedId = parseId(sp.client);
  const fromClient = options.find((client) => client.id === requestedId);
  const back = fromClient
    ? { href: "/admin/clients", label: "Back to clients" }
    : { href: "/admin/job-codes", label: "Back to job codes" };

  if (!options.length) {
    return (
      <>
        <PageHeader back={back} title="New job code" />
        <Flash error={sp.error} />
        <EmptyState icon={Building} title="Set up a client first"
          action={<LinkButton href="/admin/clients#add-client" icon={Plus}>Go to clients</LinkButton>}>
          Save an active client, then create its job code and add people to the team.
        </EmptyState>
      </>
    );
  }

  const [people, defaultBuffer, defaultPercent] = await Promise.all([
    db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(eq(users.active, true)).orderBy(users.name, users.id),
    getSetting(db, "default_buffer_days"),
    getSetting(db, "disbursement_percent"),
  ]);
  return (
    <>
      <PageHeader back={back} title="New job code" subtitle="Create the job code and add its team in one step." />
      <Flash error={sp.error} ok={sp.ok} />
      <JobCodeForm
        clients={options}
        clientId={fromClient?.id ?? (options.length === 1 ? options[0].id : undefined)}
        cancelHref={back.href}
        defaultBuffer={defaultBuffer}
        defaultPercent={defaultPercent}
        people={people}
      />
    </>
  );
}
