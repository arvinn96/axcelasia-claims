import { parseId } from "@/lib/finance/common";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { exportBatches } from "@/db/schema";
import { requireFinance } from "@/lib/auth";
import { readStored } from "@/lib/storage";

export async function GET(_req: Request, ctx: { params: Promise<{ batchId: string }> }) {
  await requireFinance();
  const id = (parseId((await ctx.params).batchId) ?? 0);
  const db = await getDb();
  const [b] = id > 0 ? await db.select().from(exportBatches).where(eq(exportBatches.id, id)) : [];
  if (!b || !b.filePath) return new Response("Not found", { status: 404 });
  const data = await readStored(b.filePath);
  return new Response(new Uint8Array(data), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${b.batchNo}.csv"` },
  });
}
