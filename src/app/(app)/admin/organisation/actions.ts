"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { getOrganisation, updateOrganisation } from "@/lib/organisation";
import { UploadError, saveUpload } from "@/lib/storage";
import { done, fail, parseForm, reqStr } from "@/lib/admin/common";

const BACK = "/admin/organisation";

function refresh() {
  revalidatePath("/", "layout");
}

export async function saveOrganisation(fd: FormData) {
  const admin = await requireAdmin();
  const v = parseForm(z.object({ companyName: reqStr("Company name") }), fd, BACK);
  const db = await getDb();
  const org = await getOrganisation(db);
  const patch: Parameters<typeof updateOrganisation>[2] = { companyName: v.companyName, updatedById: admin.id };
  const file = fd.get("logo");
  let uploaded = false;
  if (file instanceof File && file.size > 0) {
    try {
      const stored = await saveUpload(file, "branding");
      if (!stored.mime.startsWith("image/")) fail(BACK, "The logo must be an image (PNG, JPG or WEBP).");
      patch.logoPath = stored.filePath;
      patch.logoMime = stored.mime;
      uploaded = true;
    } catch (e) {
      if (e instanceof UploadError) fail(BACK, e.message);
      throw e;
    }
  }
  await updateOrganisation(db, org.id, patch);
  await audit(db, admin.id, "organisation", org.id, uploaded ? "update_logo" : "update", { companyName: org.companyName, logoPath: org.logoPath }, { companyName: v.companyName, logoPath: patch.logoPath ?? org.logoPath });
  refresh();
  done(BACK, uploaded ? "Company profile and logo saved." : "Company profile saved.");
}

export async function useDefaultLogo() {
  const admin = await requireAdmin();
  const db = await getDb();
  const org = await getOrganisation(db);
  await updateOrganisation(db, org.id, { logoPath: null, logoMime: null, updatedById: admin.id });
  await audit(db, admin.id, "organisation", org.id, "reset_logo", { logoPath: org.logoPath }, { logoPath: null });
  refresh();
  done(BACK, "The default logo is back in use.");
}
