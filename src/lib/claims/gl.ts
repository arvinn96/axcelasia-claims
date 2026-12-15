import { eq } from "drizzle-orm";
import type { DB } from "@/db";
import { categorySubtypes, expenseCategories } from "@/db/schema";

type GlCols = { glChargeableId: number | null; glNonChargeableId: number | null };

/** Sub-type GL if set, else category GL; chargeable or non-chargeable side. */
export function pickGl(category: GlCols, subtype: GlCols | null | undefined, chargeable: boolean): number | null {
  if (chargeable) return subtype?.glChargeableId ?? category.glChargeableId ?? null;
  return subtype?.glNonChargeableId ?? category.glNonChargeableId ?? null;
}

export async function resolveGlAccountId(db: DB, categoryId: number, subtypeId: number | null | undefined, chargeable: boolean): Promise<number | null> {
  const [cat] = await db.select().from(expenseCategories).where(eq(expenseCategories.id, categoryId));
  if (!cat) return null;
  let sub: GlCols | null = null;
  if (subtypeId) {
    const [s] = await db.select().from(categorySubtypes).where(eq(categorySubtypes.id, subtypeId));
    sub = s ?? null;
  }
  return pickGl(cat, sub, chargeable);
}
