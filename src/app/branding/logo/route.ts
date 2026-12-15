import fs from "node:fs/promises";
import path from "node:path";
import { getDb } from "@/db";
import { getOrganisation } from "@/lib/organisation";
import { readStored } from "@/lib/storage";

/** The company logo (public: it appears on the sign-in page). Uploaded logo if set, else the built-in default. */
export async function GET() {
  const db = await getDb();
  const org = await getOrganisation(db);
  let data: Buffer;
  let mime = "image/jpeg";
  try {
    if (!org.logoPath) throw new Error("default");
    data = await readStored(org.logoPath);
    mime = org.logoMime ?? "image/png";
  } catch {
    data = await fs.readFile(path.join(process.cwd(), "public", "branding", "default-logo.jpg"));
  }
  return new Response(new Uint8Array(data), {
    headers: { "Content-Type": mime, "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff" },
  });
}
