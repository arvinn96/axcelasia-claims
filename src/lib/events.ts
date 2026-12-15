import type { DB } from "@/db";
import { events } from "@/db/schema";

/**
 * Business events for future modules (staff assignment, document management) to react to without
 * changing claims code. Types: claim.submitted, claim.approved, claim.returned, claim.rejected,
 * claim.processed, billing.recorded, gl.exported, jobcode.closed ...
 */
export async function emitEvent(db: DB, e: { type: string; entity: string; entityId: number | null; actorId?: number | null; payload?: unknown }) {
  await db.insert(events).values({ type: e.type, entity: e.entity, entityId: e.entityId, actorId: e.actorId ?? null, payload: (e.payload ?? null) as object | null });
}
