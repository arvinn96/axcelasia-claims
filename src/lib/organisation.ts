import { eq } from "drizzle-orm";
import type { DB } from "@/db";
import { organisation } from "@/db/schema";

export type Organisation = typeof organisation.$inferSelect;

/** The company profile; created with defaults the first time it is needed. */
export async function getOrganisation(db: DB): Promise<Organisation> {
  const [row] = await db.select().from(organisation).orderBy(organisation.id).limit(1);
  if (row) return row;
  const [created] = await db.insert(organisation).values({ companyName: "Axcelasia" }).returning();
  return created;
}

export async function updateOrganisation(db: DB, id: number, values: Partial<Pick<Organisation, "companyName" | "logoPath" | "logoMime" | "updatedById">>) {
  await db.update(organisation).set({ ...values, updatedAt: new Date() }).where(eq(organisation.id, id));
}

/** Public address of the current logo (changes when the logo changes, so browsers don't show an old one). */
export function logoUrl(org: Organisation): string {
  return `/branding/logo?v=${org.updatedAt.getTime()}`;
}
