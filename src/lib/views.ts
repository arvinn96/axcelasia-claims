import type { DB } from "@/db";
import { viewLog } from "@/db/schema";

/** Record that someone opened a claim, receipt, project summary or pack. Never blocks the page. */
export async function logView(db: DB, userId: number, entity: "claim" | "attachment" | "pack" | "project_summary" | "approval", entityId: number | null) {
  try {
    await db.insert(viewLog).values({ userId, entity, entityId });
  } catch {
    /* logging must not break viewing */
  }
}
