import { getDb } from "@/db";
import { glAccounts } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { Flash } from "../../_components/Flash";
import { CategoryForm } from "../_form";

export default async function NewCategoryPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = await getDb();
  const gls = await db.select().from(glAccounts).orderBy(glAccounts.code);
  return (
    <>
      <PageHeader back={{ href: "/admin/categories", label: "Back to categories" }} title="New category" subtitle="Choose the GL accounts it posts to, so claims export correctly. You can add sub-types afterwards." />
      <Flash error={sp.error} ok={sp.ok} />
      <CategoryForm gls={gls} />
    </>
  );
}
