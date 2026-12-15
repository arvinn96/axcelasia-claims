import { describe, expect, it } from "vitest";
import { orphanPath, writeExportFile, type FileIo } from "./export-file";

function memoryIo(initial: Record<string, string> = {}) {
  const files = new Map(Object.entries(initial).map(([k, v]) => [k, Buffer.from(v)]));
  const io: FileIo = {
    read: async (rel) => {
      const f = files.get(rel);
      if (!f) throw Object.assign(new Error("missing"), { code: "ENOENT" });
      return f;
    },
    write: async (rel, data) => void files.set(rel, Buffer.from(data)),
    remove: async (rel) => void files.delete(rel),
  };
  return { io, files };
}

describe("writeExportFile", () => {
  const now = new Date("2026-12-10T08:30:15.123Z");
  it("writes a new file when nothing is in the way", async () => {
    const { io, files } = memoryIo();
    expect(await writeExportFile(io, "exports/GL-2026-0001.csv", "new", now)).toEqual({ movedTo: null });
    expect(files.get("exports/GL-2026-0001.csv")?.toString()).toBe("new");
  });
  it("keeps an unknown existing file aside and writes the new one", async () => {
    const { io, files } = memoryIo({ "exports/GL-2026-0001.csv": "old" });
    const r = await writeExportFile(io, "exports/GL-2026-0001.csv", "new", now);
    expect(r.movedTo).toBe("exports/GL-2026-0001.orphan-20261210T083015123.csv");
    expect(files.get(r.movedTo!)?.toString()).toBe("old");
    expect(files.get("exports/GL-2026-0001.csv")?.toString()).toBe("new");
  });
  it("names the orphan beside the original", () => expect(orphanPath("exports/GL-2026-0002.csv", "X")).toBe("exports/GL-2026-0002.orphan-X.csv"));
});
