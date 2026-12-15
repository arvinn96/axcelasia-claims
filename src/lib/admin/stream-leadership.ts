import type { DB } from "@/db";
import { settings } from "@/db/schema";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";

const keyPrefix = "stream-leadership:";
const leadershipSchema = z.object({
  managerId: z.number().int().positive().nullable(),
  directorId: z.number().int().positive().nullable(),
});

export type StreamLeadership = z.infer<typeof leadershipSchema>;
export const unassignedLeadership: StreamLeadership = { managerId: null, directorId: null };

// Use client-scoped settings for the assignments until streams have dedicated columns.
export function streamLeadershipKey(streamId: number) {
  return `${keyPrefix}${streamId}`;
}

export async function getStreamLeadership(db: DB, streamIds: number[]) {
  const leadership = new Map<number, StreamLeadership>();
  if (!streamIds.length) return leadership;

  const rows = await db.selectDistinctOn([settings.key], { key: settings.key, value: settings.value })
    .from(settings)
    .where(and(eq(settings.level, "client"), inArray(settings.key, streamIds.map(streamLeadershipKey))))
    .orderBy(settings.key, desc(settings.id));
  for (const row of rows) {
    const assignment = leadershipSchema.safeParse(row.value);
    if (assignment.success) leadership.set(Number(row.key.slice(keyPrefix.length)), assignment.data);
  }
  return leadership;
}
