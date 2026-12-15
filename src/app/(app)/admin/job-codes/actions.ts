"use server";
import { and, eq, ilike, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { advances, billingEntries, billingRateCards, clients, clientSites, claimLines, claims, jobCodeMembers, jobCodes, jobRoleEnum, offices, settings, siteVisitPlans, streams, users } from "@/db/schema";
import { requireAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { getIntegration } from "@/lib/integrations";
import { measureReturnKm } from "@/lib/google/maps";
import { CLIENT_JOB_STREAM_NAME } from "@/lib/admin/client-jobs";
import { firstAvailableJobCode, jobCodePrefix } from "@/lib/admin/job-code-number";
import { checkbox, done, fail, optId, optNum, optStr, parseForm, reqDate, reqInt, reqNum, reqStr } from "@/lib/admin/common";

import { inTx, parseId } from "@/lib/finance/common";

const roleSchema = z.enum(jobRoleEnum.enumValues, { error: "Choose a role" });

function initialTeam(fd: FormData, back: string) {
  const people = fd.getAll("teamUserId");
  const roles = fd.getAll("teamRole");
  if (people.length !== roles.length) fail(back, "Choose a role for each team member.");

  const team = new Map<number, z.infer<typeof roleSchema>>();
  people.forEach((person, i) => {
    if (person === "") return;
    const userId = parseId(person);
    if (userId === null) fail(back, "Choose a valid person for the project team.");
    const role = roleSchema.safeParse(roles[i]);
    if (!role.success) fail(back, "Choose a role for each team member.");
    if (team.has(userId)) fail(back, "Add each person to the project team once.");
    team.set(userId, role.data);
  });
  return [...team].map(([userId, role]) => ({ userId, role }));
}

const jobSchema = z.object({
  id: optId.pipe(z.number().int().positive().max(2147483647).nullable()),
  clientId: reqInt("Client").pipe(z.number().int().positive().max(2147483647, "Choose a valid client")),
  name: reqStr("Name"),
  startDate: reqDate("Start date"),
  endDate: reqDate("End date"),
  bufferDays: reqInt("Buffer days").pipe(z.number().min(0, "Buffer days cannot be negative")),
  status: z.enum(["draft", "active"], { error: "Choose a status" }),
  billable: checkbox,
  engagementFee: optNum,
  billingBasis: z.enum(["percent_fee", "itemised", "fixed", "not_billable"], { error: "Choose a billing basis" }),
  billingPercent: optNum,
  fixedBillingAmount: optNum,
  confidential: checkbox,
  codeName: optStr,
  extensionReason: optStr,
});

export async function saveJobCode(fd: FormData) {
  const admin = await requireAdmin();
  const rawId = parseId(fd.get("id"));
  const selectedClient = parseId(fd.get("clientId"));
  const back = rawId ? `/admin/job-codes/${rawId}` : `/admin/job-codes/new${selectedClient ? `?client=${selectedClient}` : ""}`;
  const v = parseForm(jobSchema, fd, back);
  const db = await getDb();

  if (v.endDate < v.startDate) fail(back, "End date cannot be before the start date.");
  if (v.billingBasis === "fixed" && (v.fixedBillingAmount == null || v.fixedBillingAmount <= 0)) fail(back, "Enter the fixed billing amount.");
  if (v.confidential && !v.codeName) fail(back, "Confidential job codes need a code name.");
  if (v.billingPercent != null && (v.billingPercent < 0 || v.billingPercent > 100)) fail(back, "Billing percent must be between 0 and 100.");

  const team = rawId ? [] : initialTeam(fd, back);
  const { job, isExtension } = await inTx(db, async (tx) => {
    // Serialize reservations and releases, including clients with the same prefix.
    await tx.execute(sql`lock table job_codes in share row exclusive mode`);
    const [before] = rawId ? await tx.select().from(jobCodes).where(eq(jobCodes.id, rawId)).for("update") : [];
    if (rawId && !before) fail("/admin/job-codes", "Job code not found.");

    const isExtension = !!before && (before.endDate !== v.endDate || before.bufferDays !== v.bufferDays);
    if (isExtension && !v.extensionReason) fail(back, "Changing the end date or buffer is an extension. Please give a reason.");

    const [existingStream] = before
      ? await tx.select().from(streams).where(eq(streams.id, before.streamId))
      : [];
    // Lock the client while looking up or creating its shared group.
    const [client] = await tx.select().from(clients).where(eq(clients.id, v.clientId)).for("update");
    if (!client || (!client.active && existingStream?.clientId !== client.id)) fail(back, "Choose an active client.");

    let stream = existingStream?.clientId === client.id ? existingStream : undefined;
    if (!stream) {
      [stream] = await tx.select().from(streams)
        .where(and(eq(streams.clientId, client.id), eq(streams.name, CLIENT_JOB_STREAM_NAME)))
        .orderBy(streams.id).limit(1);
    }
    if (!stream) {
      [stream] = await tx.insert(streams).values({ clientId: client.id, name: CLIENT_JOB_STREAM_NAME }).returning();
      await audit(tx, admin.id, "stream", stream.id, "create", undefined, stream);
    }

    const values = {
      streamId: stream.id,
      name: v.name,
      startDate: v.startDate,
      endDate: v.endDate,
      bufferDays: v.bufferDays,
      status: v.status,
      activatedOnce: !!before?.activatedOnce || before?.status === "active" || v.status === "active",
      billable: v.billable,
      engagementFee: v.engagementFee,
      billingBasis: v.billingBasis,
      billingPercent: v.billingPercent,
      fixedBillingAmount: v.billingBasis === "fixed" ? v.fixedBillingAmount : null,
      confidential: v.confidential,
      codeName: v.codeName,
    };

    if (before) {
      const [after] = await tx.update(jobCodes).set(values).where(eq(jobCodes.id, before.id)).returning();
      await audit(tx, admin.id, "job_code", before.id, isExtension ? "extend" : "update",
        before, isExtension ? { ...after, extensionReason: v.extensionReason } : after);
      return { job: after, isExtension };
    }

    if (team.length) {
      const activePeople = await tx.select({ id: users.id }).from(users)
        .where(and(eq(users.active, true), inArray(users.id, team.map((member) => member.userId))))
        .for("share");
      if (activePeople.length !== team.length) fail(back, "Choose only active people for the project team.");
    }
    const prefix = jobCodePrefix(client.code, client.name);
    const existing = await tx.select({ code: jobCodes.code }).from(jobCodes).where(ilike(jobCodes.code, prefix + "-%"));
    const code = firstAvailableJobCode(prefix, existing.map((row) => row.code));
    const [row] = await tx.insert(jobCodes).values({ ...values, code }).returning();
    await audit(tx, admin.id, "job_code", row.id, "create", undefined, row);
    if (team.length) {
      const members = await tx.insert(jobCodeMembers).values(team.map((member) => ({
        ...member,
        jobCodeId: row.id,
        addedById: admin.id,
      }))).returning();
      for (const member of members) await audit(tx, admin.id, "job_code_member", member.id, "add", undefined, member);
    }
    return { job: row, isExtension };
  });

  revalidatePath("/admin/clients");
  revalidatePath("/admin/job-codes");
  if (!rawId) {
    if (team.length) revalidatePath("/claims/new");
    const message = team.length
      ? `Job code created with ${team.length} team member${team.length === 1 ? "" : "s"}.`
      : "Job code created. You can add people on the Team tab.";
    done(`/admin/job-codes/${job.id}?tab=team`, message);
  }
  revalidatePath(back);
  done(back, isExtension ? "Job code saved. The extension has been recorded." : "Job code saved.");
}

export async function deleteDraftJob(fd: FormData) {
  const admin = await requireAdmin();
  const id = parseId(fd.get("jobCodeId"));
  if (!id) fail("/admin/job-codes", "Job code not found.");
  const back = `/admin/job-codes/${id}`;
  const db = await getDb();

  const code = await inTx(db, async (tx) => {
    await tx.execute(sql`lock table job_codes in share row exclusive mode`);
    const [job] = await tx.select().from(jobCodes).where(eq(jobCodes.id, id)).for("update");
    if (!job || job.status !== "draft" || job.activatedOnce) fail(back, "Only job codes that have never been active can be deleted.");

    const [claim] = await tx.select({ id: claims.id }).from(claims).where(eq(claims.jobCodeId, id)).limit(1);
    const [advance] = await tx.select({ id: advances.id }).from(advances).where(eq(advances.jobCodeId, id)).limit(1);
    const [visit] = await tx.select({ id: siteVisitPlans.id }).from(siteVisitPlans).where(eq(siteVisitPlans.jobCodeId, id)).limit(1);
    const [bill] = await tx.select({ id: billingEntries.id }).from(billingEntries).where(eq(billingEntries.jobCodeId, id)).limit(1);
    if (claim || advance || visit || bill) fail(back, "This job is already linked to claims, advances, visits or billing and cannot be deleted.");

    // Team and client sites belong to this unused draft.
    await tx.delete(jobCodeMembers).where(eq(jobCodeMembers.jobCodeId, id));
    await tx.delete(clientSites).where(eq(clientSites.jobCodeId, id));
    await tx.delete(settings).where(and(eq(settings.level, "job"), eq(settings.scopeId, id)));
    await tx.delete(billingRateCards).where(and(eq(billingRateCards.level, "job"), eq(billingRateCards.scopeId, id)));
    await tx.delete(jobCodes).where(eq(jobCodes.id, id));
    await audit(tx, admin.id, "job_code", id, "delete_draft", job);
    return job.code;
  });
  revalidatePath("/admin/clients");
  revalidatePath("/admin/job-codes");
  revalidatePath(back);
  done("/admin/job-codes", `Draft ${code} deleted. Its code is available again.`);
}

const memberSchema = z.object({
  jobCodeId: reqInt("Job code"),
  userId: reqInt("Person"),
  role: roleSchema,
});

export async function addMember(fd: FormData) {
  const admin = await requireAdmin();
  const jid = Number(fd.get("jobCodeId"));
  const page = `/admin/job-codes/${jid}`;
  const back = `${page}?tab=team`;
  const v = parseForm(memberSchema, fd, back);
  const db = await getDb();
  const [u] = await db.select().from(users).where(eq(users.id, v.userId));
  if (!u) fail(back, "Person not found.");
  const [exists] = await db.select().from(jobCodeMembers).where(and(eq(jobCodeMembers.jobCodeId, jid), eq(jobCodeMembers.userId, v.userId)));
  if (exists) fail(back, `${u.name} is already on this team.`);
  const [row] = await db.insert(jobCodeMembers).values({ jobCodeId: jid, userId: v.userId, role: v.role, addedById: admin.id }).returning();
  await audit(db, admin.id, "job_code_member", row.id, "add", undefined, row);
  revalidatePath(page);
  done(back, `${u.name} added to the team.`);
}

export async function changeMemberRole(fd: FormData) {
  const admin = await requireAdmin();
  const jid = Number(fd.get("jobCodeId"));
  const page = `/admin/job-codes/${jid}`;
  const back = `${page}?tab=team`;
  const v = parseForm(z.object({ memberId: reqInt("Member"), role: memberSchema.shape.role }), fd, back);
  const db = await getDb();
  const [before] = await db.select().from(jobCodeMembers).where(and(eq(jobCodeMembers.id, v.memberId), eq(jobCodeMembers.jobCodeId, jid)));
  if (!before) fail(back, "Team member not found.");
  const [after] = await db.update(jobCodeMembers).set({ role: v.role }).where(eq(jobCodeMembers.id, v.memberId)).returning();
  await audit(db, admin.id, "job_code_member", v.memberId, "change_role", before, after);
  revalidatePath(page);
  done(back, "Role updated.");
}

export async function removeMember(fd: FormData) {
  const admin = await requireAdmin();
  const jid = Number(fd.get("jobCodeId"));
  const page = `/admin/job-codes/${jid}`;
  const back = `${page}?tab=team`;
  const v = parseForm(z.object({ memberId: reqInt("Member") }), fd, back);
  const db = await getDb();
  const [before] = await db.select().from(jobCodeMembers).where(and(eq(jobCodeMembers.id, v.memberId), eq(jobCodeMembers.jobCodeId, jid)));
  if (!before) fail(back, "Team member not found.");
  await db.delete(jobCodeMembers).where(eq(jobCodeMembers.id, v.memberId));
  await audit(db, admin.id, "job_code_member", v.memberId, "remove", before, undefined);
  revalidatePath(page);
  done(back, "Team member removed.");
}

const siteSchema = z.object({
  jobCodeId: reqInt("Job code"),
  siteId: optId,
  label: reqStr("Label"),
  address: reqStr("Address"),
  returnKm: optNum.pipe(z.number().min(0, "Distance cannot be negative").nullable()),
});

const MEASURE_FAILED = "Google Maps could not measure the distance. Check the address (and that the Routes API is enabled for the key), or type the distance in.";

/** Address of the default office (else the first one): where distances are measured from. */
async function officeAddress(db: Awaited<ReturnType<typeof getDb>>): Promise<string | null> {
  const offs = await db.select().from(offices).orderBy(offices.id);
  return (offs.find((o) => o.isDefault) ?? offs[0])?.address ?? null;
}

export async function saveSite(fd: FormData) {
  const admin = await requireAdmin();
  const jid = Number(fd.get("jobCodeId"));
  const page = `/admin/job-codes/${jid}`;
  const back = `${page}?tab=sites`;
  const v = parseForm(siteSchema, fd, back);
  const db = await getDb();
  const [job] = await db.select().from(jobCodes).where(eq(jobCodes.id, v.jobCodeId));
  if (!job) fail("/admin/job-codes", "Job code not found.");
  const mapsOn = !!(await getIntegration(db, "GOOGLE_MAPS_API_KEY"));
  let before: typeof clientSites.$inferSelect | undefined;
  if (v.siteId) {
    [before] = await db.select().from(clientSites).where(and(eq(clientSites.id, v.siteId), eq(clientSites.jobCodeId, v.jobCodeId)));
    if (!before) fail(back, "Client site not found.");
  }
  // Decide the distance: a typed number that differs from the stored one is "typed in"; otherwise measure
  // when Google Maps is on and the site is new, has no distance yet, or its address changed; otherwise keep what is there.
  let km = before?.returnKmFromOffice ?? null;
  let measuredBy: string = before?.measuredBy ?? "manual";
  const typedNew = v.returnKm != null && v.returnKm !== before?.returnKmFromOffice;
  const addressChanged = !!before && before.address !== v.address;
  if (typedNew) {
    km = v.returnKm;
    measuredBy = "manual";
  } else if (mapsOn && (!before || km == null || addressChanged)) {
    const from = await officeAddress(db);
    if (!from) fail(back, "Add an office first (Admin → Users → Offices); distances are measured from the default office.");
    const m = await measureReturnKm(db, from, v.address);
    if (m == null) fail(back, MEASURE_FAILED);
    km = m;
    measuredBy = "google";
  } else if (km == null) {
    fail(back, "Type in the return distance (Google Maps is not set up, so it cannot be measured).");
  }
  if (!before) {
    const [row] = await db
      .insert(clientSites)
      .values({ jobCodeId: v.jobCodeId, label: v.label, address: v.address, returnKmFromOffice: km, measuredBy, createdById: admin.id })
      .returning();
    await audit(db, admin.id, "client_site", row.id, measuredBy === "google" ? "measure_distance" : "create", undefined, row);
    revalidatePath(page);
    done(back, measuredBy === "google" ? `Client site added. Google Maps measured ${km} km (office to site and back).` : "Client site added.");
  }
  const [after] = await db
    .update(clientSites)
    .set({ label: v.label, address: v.address, returnKmFromOffice: km, measuredBy })
    .where(eq(clientSites.id, before.id))
    .returning();
  await audit(db, admin.id, "client_site", before.id, measuredBy === "google" && (before.measuredBy !== "google" || km !== before.returnKmFromOffice) ? "measure_distance" : "update", before, after);
  revalidatePath(page);
  done(back, measuredBy === "google" && km !== before.returnKmFromOffice ? `Client site saved. Google Maps measured ${km} km.` : "Client site saved.");
}

export async function measureSite(fd: FormData) {
  const admin = await requireAdmin();
  const jid = Number(fd.get("jobCodeId"));
  const page = `/admin/job-codes/${jid}`;
  const back = `${page}?tab=sites`;
  const v = parseForm(z.object({ siteId: reqInt("Site") }), fd, back);
  const db = await getDb();
  if (!(await getIntegration(db, "GOOGLE_MAPS_API_KEY"))) fail(back, "Add the Google Maps key on Admin → Integrations to measure distances. Until then they are typed in.");
  const [before] = await db.select().from(clientSites).where(and(eq(clientSites.id, v.siteId), eq(clientSites.jobCodeId, jid)));
  if (!before) fail(back, "Client site not found.");
  const from = await officeAddress(db);
  if (!from) fail(back, "Add an office first (Admin → Users → Offices); distances are measured from the default office.");
  const km = await measureReturnKm(db, from, before.address);
  if (km == null) fail(back, MEASURE_FAILED);
  const [after] = await db.update(clientSites).set({ returnKmFromOffice: km, measuredBy: "google" }).where(eq(clientSites.id, v.siteId)).returning();
  await audit(db, admin.id, "client_site", v.siteId, "measure_distance", before, after);
  revalidatePath(page);
  done(back, `Measured by Google Maps: ${km} km, office to site and back.`);
}

export async function deleteSite(fd: FormData) {
  const admin = await requireAdmin();
  const jid = Number(fd.get("jobCodeId"));
  const page = `/admin/job-codes/${jid}`;
  const back = `${page}?tab=sites`;
  const v = parseForm(z.object({ siteId: reqInt("Site") }), fd, back);
  const db = await getDb();
  const [before] = await db.select().from(clientSites).where(and(eq(clientSites.id, v.siteId), eq(clientSites.jobCodeId, jid)));
  if (!before) fail(back, "Client site not found.");
  const used = await db.select({ id: claimLines.id }).from(claimLines).where(eq(claimLines.clientSiteId, v.siteId)).limit(1);
  if (used.length) fail(back, "This site is used by claim lines, so it cannot be deleted.");
  await db.delete(clientSites).where(eq(clientSites.id, v.siteId));
  await audit(db, admin.id, "client_site", v.siteId, "delete", before, undefined);
  revalidatePath(page);
  done(back, "Client site deleted.");
}

export async function confirmSite(fd: FormData) {
  const admin = await requireAdmin();
  const jid = Number(fd.get("jobCodeId"));
  const page = `/admin/job-codes/${jid}`;
  const back = `${page}?tab=sites`;
  const v = parseForm(z.object({ siteId: reqInt("Site") }), fd, back);
  const db = await getDb();
  const [before] = await db.select().from(clientSites).where(and(eq(clientSites.id, v.siteId), eq(clientSites.jobCodeId, jid)));
  if (!before) fail(back, "Client site not found.");
  if (before.measuredBy !== "staff") fail(back, "This distance has already been confirmed.");
  const [after] = await db.update(clientSites).set({ measuredBy: "manual" }).where(and(eq(clientSites.id, v.siteId), eq(clientSites.measuredBy, "staff"))).returning();
  if (!after) fail(back, "This was changed by someone else; refresh and try again.");
  await audit(db, admin.id, "client_site", v.siteId, "confirm_distance", before, after);
  revalidatePath(page);
  done(back, "Distance confirmed.");
}
