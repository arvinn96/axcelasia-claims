import { like, desc } from "drizzle-orm";
import type { DB } from "@/db";
import { claims, exportBatches } from "@/db/schema";

/** CLM-2026-00001 */
export async function nextClaimNo(db: DB, year = new Date().getFullYear()): Promise<string> {
  const prefix = `CLM-${year}-`;
  const [last] = await db.select({ no: claims.claimNo }).from(claims).where(like(claims.claimNo, prefix + "%")).orderBy(desc(claims.claimNo)).limit(1);
  const n = last ? Number(last.no.slice(prefix.length)) + 1 : 1;
  return prefix + String(n).padStart(5, "0");
}

/** GL-2026-0001 */
export async function nextBatchNo(db: DB, year = new Date().getFullYear()): Promise<string> {
  const prefix = `GL-${year}-`;
  const [last] = await db.select({ no: exportBatches.batchNo }).from(exportBatches).where(like(exportBatches.batchNo, prefix + "%")).orderBy(desc(exportBatches.batchNo)).limit(1);
  const n = last ? Number(last.no.slice(prefix.length)) + 1 : 1;
  return prefix + String(n).padStart(4, "0");
}
