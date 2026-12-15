import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { jobCodes } from "@/db/schema";
import { requireFinance } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { logView } from "@/lib/views";
import { today } from "@/lib/dates";
import { computeBillable } from "@/lib/finance/billing";
import { parseId } from "@/lib/finance/common";
import { buildExpensePackDetailed } from "@/lib/finance/pack";

export const dynamic = "force-dynamic";

/**
 * Expense recovery pack as a PDF.
 *   /finance/pack?job=2                       all approved chargeable lines of the job
 *   /finance/pack?job=2&entry=5               the lines of one billing record
 *   /finance/pack?job=2&scope=ready           lines that are ready to bill (preview)
 *   add &version=internal for the internal copy (default: client)
 */
export async function GET(req: Request) {
  const user = await requireFinance();
  const q = new URL(req.url).searchParams;
  const jobId = parseId(q.get("job"));
  const entryRaw = q.get("entry");
  const entryId = entryRaw ? parseId(entryRaw) : null;
  if (!jobId || (entryRaw && !entryId)) return new Response("Not found", { status: 404 });
  const version = q.get("version") === "internal" ? "internal" : "client";
  const db = await getDb();
  const [job] = await db.select().from(jobCodes).where(eq(jobCodes.id, jobId));
  if (!job) return new Response("Not found", { status: 404 });

  const ready = q.get("scope") === "ready" && !entryId;
  let lineIds: number[] | undefined;
  if (ready) lineIds = (await computeBillable(db, jobId)).readyLines.map((l) => l.id);

  let result;
  try {
    result = await buildExpensePackDetailed(db, { jobCodeId: jobId, billingEntryId: entryId ?? undefined, lineIds: ready ? (lineIds?.length ? lineIds : [-1]) : undefined, version, preparedBy: user, preview: ready });
  } catch (e) {
    if (e instanceof Error && e.message.includes("not found")) return new Response("Not found", { status: 404 });
    throw e;
  }
  await logView(db, user.id, "pack", jobId);
  await audit(db, user.id, "expense_pack", jobId, "generate", undefined, {
    jobCode: job.code,
    billingEntryId: entryId,
    scope: entryId ? "billing_record" : ready ? "ready_to_bill" : "all_approved",
    version,
    lineCount: result.lineCount,
    documentCount: result.documentCount,
  });

  const stem = `${job.code} expense pack ${result.invoiceNo ?? today()}${version === "internal" ? " internal" : ""}.pdf`;
  const ascii = stem.replace(/[^A-Za-z0-9._ -]+/g, "-");
  return new Response(new Uint8Array(result.pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(stem)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
