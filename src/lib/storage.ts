import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

/**
 * Receipts, documents, PDF packs and journal files. Local: ./storage.
 * On Railway set STORAGE_DIR to a mounted volume (e.g. /data/storage), or files are lost on every redeploy.
 */
const ROOT = process.env.STORAGE_DIR ? path.resolve(process.env.STORAGE_DIR) : path.join(process.cwd(), "storage");

/** Only these file types are accepted as receipts and documents, checked by the file's own bytes. */
const ALLOWED: Array<{ mime: string; ext: string; test: (b: Buffer) => boolean }> = [
  { mime: "application/pdf", ext: "pdf", test: (b) => b.subarray(0, 5).toString("latin1") === "%PDF-" },
  { mime: "image/jpeg", ext: "jpg", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: "image/png", ext: "png", test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: "image/webp", ext: "webp", test: (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP" },
  { mime: "image/heic", ext: "heic", test: (b) => b.subarray(4, 8).toString("latin1") === "ftyp" && /hei|hev|mif1|msf1/.test(b.subarray(8, 12).toString("latin1")) },
];
/** Word documents, allowed only where asked for (policy documents). */
const DOCX = { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext: "docx", test: (b: Buffer) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04 };
export const ALLOWED_UPLOAD_HINT = "PDF, JPG, PNG, WEBP or HEIC, up to 15 MB";
const MAX_BYTES = 15 * 1024 * 1024;

export class UploadError extends Error {}

export type Stored = { filePath: string; sha256: string; size: number; mime: string; fileName: string };

export async function saveUpload(file: File, folder = "uploads", opts: { allowWord?: boolean } = {}): Promise<Stored> {
  const buf = Buffer.from(await file.arrayBuffer());
  if (buf.length === 0) throw new UploadError(`"${file.name}" is empty.`);
  if (buf.length > MAX_BYTES) throw new UploadError(`"${file.name}" is larger than 15 MB.`);
  const kind = [...ALLOWED, ...(opts.allowWord ? [DOCX] : [])].find((a) => a.test(buf));
  if (!kind) throw new UploadError(`"${file.name}" is not an accepted file type (${opts.allowWord ? "PDF or Word" : ALLOWED_UPLOAD_HINT}).`);
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
  const safe = (file.name.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/\.[A-Za-z0-9]+$/, "").slice(-60) || "file") + "." + kind.ext;
  const rel = path.posix.join(folder, `${Date.now()}-${sha256.slice(0, 8)}-${safe}`);
  const abs = path.join(ROOT, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, buf);
  return { filePath: rel, sha256, size: buf.length, mime: kind.mime, fileName: file.name.slice(0, 200) };
}

export async function readStored(rel: string): Promise<Buffer> {
  const abs = path.join(ROOT, rel);
  if (!abs.startsWith(ROOT + path.sep)) throw new Error("Bad path");
  return fs.readFile(abs);
}

export async function writeStored(rel: string, data: Buffer | string): Promise<string> {
  const abs = path.join(ROOT, rel);
  if (!abs.startsWith(ROOT + path.sep)) throw new Error("Bad path");
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, data);
  return rel;
}

/** Remove a stored file (used by the retention job). Missing files are ignored. */
export async function deleteStored(rel: string): Promise<void> {
  const abs = path.join(ROOT, rel);
  if (!abs.startsWith(ROOT + path.sep)) throw new Error("Bad path");
  await fs.rm(abs, { force: true });
}
