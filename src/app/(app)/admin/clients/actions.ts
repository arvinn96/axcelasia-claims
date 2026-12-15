"use server";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { clients, settings, streams, users } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { checkbox, done, fail, optId, parseForm, reqInt, reqStr } from "@/lib/admin/common";

import { getStreamLeadership, streamLeadershipKey, unassignedLeadership } from "@/lib/admin/stream-leadership";
import { today } from "@/lib/dates";
import { inTx, parseId } from "@/lib/finance/common";

const BACK = "/admin/clients";
const recordId = z.number().int().positive().max(2147483647);
const optionalRecordId = optId.pipe(recordId.nullable());
const streamSchema = z.object({
  id: reqInt("Stream").pipe(recordId),
  clientId: reqInt("Client").pipe(recordId),
  name: reqStr("Stream name"),
  managerId: optionalRecordId,
  directorId: optionalRecordId,
});

export async function saveClient(fd: FormData) {
  const admin = await requireAdmin();
  const id = parseId(fd.get("id"));
  const back = id ? `${BACK}?open=${id}` : BACK;
  const v = parseForm(z.object({
    id: optionalRecordId,
    code: reqStr("Client code").max(32, "Client code is too long"),
    name: reqStr("Client name"),
    active: checkbox,
  }), fd, back);
  const db = await getDb();

  const client = await inTx(db, async (tx) => {
    // Client codes have no unique database constraint, so serialize client writes.
    await tx.execute(sql`lock table clients in share row exclusive mode`);
    const [dup] = await tx.select({ id: clients.id }).from(clients)
      .where(v.id ? and(eq(clients.code, v.code), ne(clients.id, v.id)) : eq(clients.code, v.code))
      .limit(1);
    if (dup) fail(back, `Client code ${v.code} is already in use.`);

    if (!v.id) {
      const [row] = await tx.insert(clients).values({ code: v.code, name: v.name }).returning();
      await audit(tx, admin.id, "client", row.id, "create", undefined, row);
      return row;
    }
    const [before] = await tx.select().from(clients).where(eq(clients.id, v.id));
    if (!before) fail(back, "Client not found.");
    const [row] = await tx.update(clients).set({ code: v.code, name: v.name, active: v.active })
      .where(eq(clients.id, v.id)).returning();
    await audit(tx, admin.id, "client", v.id, "update", before, row);
    return row;
  });
  revalidatePath(BACK);
  revalidatePath("/admin/job-codes");
  if (!v.id) done(`/admin/job-codes/new?client=${client.id}`, `${client.name} created. Add a job code and its team.`);
  done(back, "Client saved.");
}

export async function saveStream(fd: FormData) {
  const admin = await requireAdmin();
  const clientId = recordId.safeParse(Number(fd.get("clientId")));
  const params = new URLSearchParams();
  if (clientId.success) {
    params.set("open", String(clientId.data));
    params.set("legacy", "1");
  }
  const query = fd.get("q");
  if (typeof query === "string" && query.trim()) params.set("q", query.trim());
  const back = params.size ? `${BACK}?${params}` : BACK;
  const v = parseForm(streamSchema, fd, back);
  const db = await getDb();
  const [client] = await db.select({ id: clients.id }).from(clients).where(eq(clients.id, v.clientId));
  if (!client) fail(back, "Client not found.");

  await inTx(db, async (tx) => {
    const [before] = await tx.select().from(streams)
      .where(and(eq(streams.id, v.id), eq(streams.clientId, v.clientId)))
      .for("update");
    if (!before) fail(back, "Stream not found.");
    const previous = (await getStreamLeadership(tx, [before.id])).get(before.id) ?? unassignedLeadership;
    const leadership = {
      managerId: fd.has("managerId") ? v.managerId : previous.managerId,
      directorId: fd.has("directorId") ? v.directorId : previous.directorId,
    };
    const changes = [
      { id: leadership.managerId, previousId: previous.managerId, label: "manager" },
      { id: leadership.directorId, previousId: previous.directorId, label: "director" },
    ].filter(({ id, previousId }) => id !== previousId);
    const newPeople = changes.map(({ id }) => id).filter((id) => id !== null);
    if (newPeople.length) {
      const people = await tx.select({ id: users.id }).from(users)
        .where(and(eq(users.active, true), inArray(users.id, newPeople)));
      const activeIds = new Set(people.map((person) => person.id));
      for (const { id, label } of changes) {
        if (id !== null && !activeIds.has(id)) fail(back, `Choose an active person as ${label} in charge.`);
      }
    }

    const [after] = await tx.update(streams).set({ name: v.name }).where(eq(streams.id, before.id)).returning();
    if (changes.length) {
      await tx.insert(settings).values({
        key: streamLeadershipKey(after.id),
        value: leadership,
        level: "client",
        scopeId: v.clientId,
        effectiveFrom: today(),
        changedById: admin.id,
      });
    }
    await audit(tx, admin.id, "stream", after.id, "update", { ...before, ...previous }, { ...after, ...leadership });
  });
  revalidatePath(BACK);
  done(back, "Stream saved.");
}
