import { eq, inArray } from "drizzle-orm";
import type { DB } from "@/db";
import { claimLines, claims, events, glAccounts } from "@/db/schema";
import { round2 } from "@/lib/money";

/**
 * B14: reversal of lines already exported to the GL. Postings are recorded in `events`:
 *   gl.exported         payload.lines = [{ lineId, amount (negative for a reversal), kind, ref }]
 *   gl.reversal_queued  entity claim_line, payload { amount, ref, reason }  (finance asked for a reversal in the next journal)
 */
export type PostedLine = { lineId: number; amount: number; kind: "original" | "reversal"; ref: string; glAccountId: number | null };

/** Pure: why does an exported line need a reversal? null when it does not. */
export function reversalReason(i: { posted: number; shouldBe: number; glChanged?: boolean }): string | null {
  if (round2(i.posted) === 0) return null;
  if (round2(i.posted) !== round2(i.shouldBe))
    return i.shouldBe === 0 ? `Exported as RM ${i.posted.toFixed(2)} but the line is no longer approved.` : `Approved amount changed from RM ${i.posted.toFixed(2)} (exported) to RM ${i.shouldBe.toFixed(2)}.`;
  // Undoing "paid" is not a reason by itself: the money posted to the GL is still right.
  if (i.glChanged) return "The GL account of the line changed after it was exported.";
  return null;
}

export const reversalRef = (claimNo: string, lineNo: number) => `Reversal of ${claimNo} line ${lineNo}`;

export type ReversalRow = { lineId: number; claimNo: string; lineNo: number; glAccountId: number | null; glCode: string | null; amount: number; reason: string; ref: string; queued: boolean };

export async function reversalRows(db: DB): Promise<ReversalRow[]> {
  const ev = await db.select().from(events).where(inArray(events.type, ["gl.exported", "gl.reversal_queued"])).orderBy(events.id);
  const net = new Map<number, { posted: number; lastAt: Date; lastEventId: number; glAccountId: number | null }>();
  const queuedAt = new Map<number, number>();
  for (const e of ev) {
    if (e.type === "gl.exported") {
      const lines = ((e.payload as { lines?: PostedLine[] } | null)?.lines ?? []) as PostedLine[];
      for (const l of lines) {
        const cur = net.get(l.lineId) ?? { posted: 0, lastAt: e.createdAt, lastEventId: e.id, glAccountId: l.glAccountId };
        net.set(l.lineId, { posted: round2(cur.posted + l.amount), lastAt: e.createdAt, lastEventId: e.id, glAccountId: l.glAccountId ?? cur.glAccountId });
      }
    } else if (e.entityId) queuedAt.set(e.entityId, e.id);
  }
  const ids = [...net.entries()].filter(([, v]) => v.posted !== 0).map(([id]) => id);
  if (!ids.length) return [];
  const rows = await db.select({ l: claimLines, c: claims }).from(claimLines).innerJoin(claims, eq(claims.id, claimLines.claimId)).where(inArray(claimLines.id, ids));
  const claimIds = [...new Set(rows.map((r) => r.c.id))];
  const siblings = await db.select({ id: claimLines.id, claimId: claimLines.claimId }).from(claimLines).where(inArray(claimLines.claimId, claimIds)).orderBy(claimLines.id);
  const gl = new Map((await db.select().from(glAccounts)).map((g) => [g.id, g.code]));
  const out: ReversalRow[] = [];
  for (const { l, c } of rows) {
    const p = net.get(l.id)!;
    const shouldBe = (c.status === "approved" || c.status === "processed") && l.lineStatus === "approved" ? l.amountApproved ?? 0 : 0;
    const glChanged = p.glAccountId !== null && l.glAccountId !== null && p.glAccountId !== l.glAccountId;
    const reason = reversalReason({ posted: p.posted, shouldBe, glChanged });
    const lineNo = siblings.filter((s) => s.claimId === c.id).findIndex((s) => s.id === l.id) + 1;
    const queued = (queuedAt.get(l.id) ?? 0) > p.lastEventId;
    if (reason || queued) out.push({ lineId: l.id, claimNo: c.claimNo, lineNo, glAccountId: p.glAccountId, glCode: p.glAccountId ? gl.get(p.glAccountId) ?? null : null, amount: -p.posted, reason: reason ?? "Queued for the next journal.", ref: reversalRef(c.claimNo, lineNo), queued });
  }
  return out;
}
