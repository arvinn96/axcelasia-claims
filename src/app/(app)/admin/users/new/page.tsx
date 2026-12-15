import { getDb } from "@/db";
import { offices, users } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { Flash } from "../../_components/Flash";
import { UserForm } from "../_form";

export default async function NewUserPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = await getDb();
  const people = await db.select({ id: users.id, name: users.name }).from(users).orderBy(users.name);
  const offs = await db.select({ id: offices.id, name: offices.name }).from(offices).orderBy(offices.name);
  return (
    <>
      <PageHeader back={{ href: "/admin/users", label: "Back to people" }} title="New person" subtitle="They sign in with a username (their first name unless you change it) and password, or with Microsoft 365 once that is switched on." />
      <Flash error={sp.error} ok={sp.ok} />
      <UserForm people={people} offices={offs} />
    </>
  );
}
