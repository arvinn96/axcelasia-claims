/**
 * Writing a GL journal file. The database decides which batch numbers exist; the disk follows it.
 * If a file is already sitting at the path for a number the database does not know (left over from an old
 * database, a restored backup or a manual copy), keep it by moving it aside and write the new file.
 */
export type FileIo = {
  read: (rel: string) => Promise<Buffer>;
  write: (rel: string, data: Buffer | string) => Promise<unknown>;
  remove: (rel: string) => Promise<void>;
};

export function orphanPath(rel: string, stamp: string): string {
  const m = rel.match(/^(.*?)(\.[^./]+)?$/);
  return `${m?.[1] ?? rel}.orphan-${stamp}${m?.[2] ?? ""}`;
}

/** Returns the path the old file was moved to, or null when nothing was in the way. */
export async function writeExportFile(io: FileIo, rel: string, data: string, now: Date = new Date()): Promise<{ movedTo: string | null }> {
  let movedTo: string | null = null;
  let old: Buffer | null = null;
  try {
    old = await io.read(rel);
  } catch (e) {
    if ((e as { code?: string }).code !== "ENOENT") throw e;
  }
  if (old) {
    const stamp = now.toISOString().replace(/[-:.]/g, "").replace("Z", "");
    movedTo = orphanPath(rel, stamp);
    await io.write(movedTo, old);
    await io.remove(rel);
  }
  await io.write(rel, data);
  return { movedTo };
}
