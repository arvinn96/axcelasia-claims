import "server-only";
import path from "node:path";
import fs from "node:fs";
import * as schema from "./schema";
import type { PgliteDatabase } from "drizzle-orm/pglite";

export type DB = PgliteDatabase<typeof schema>;
export { schema };

type Holder = { promise?: Promise<DB> };
const g = globalThis as unknown as { __claimsDb?: Holder };
g.__claimsDb ??= {};

const MIGRATIONS = path.join(process.cwd(), "drizzle");

async function open(): Promise<DB> {
  const url = process.env.DATABASE_URL;
  let db: DB;
  if (url) {
    // Hosted Postgres (Railway). Same query API as the local database.
    const { Pool } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    const pool = new Pool({ connectionString: url, max: 10 });
    const pgDb = drizzle(pool, { schema });
    await migrate(pgDb, { migrationsFolder: MIGRATIONS });
    db = pgDb as unknown as DB;
  } else {
    // Local: Postgres compiled to run inside Node, stored in ./data/pglite. Nothing to install.
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const dir = process.env.PGLITE_DIR ?? path.join(process.cwd(), "data", "pglite");
    fs.mkdirSync(dir, { recursive: true });
    const client = new PGlite(dir);
    const liteDb = drizzle(client, { schema });
    await migrate(liteDb, { migrationsFolder: MIGRATIONS });
    db = liteDb;
  }
  const { seedIfEmpty } = await import("./seed");
  await seedIfEmpty(db);
  startBackgroundJobs(db);
  return db;
}

/** Periodic jobs for this process: send queued emails every minute; run due daily jobs every 10 minutes. */
function startBackgroundJobs(db: DB) {
  const mail = setInterval(() => {
    import("@/lib/microsoft/mailer").then(({ processOutbox }) => processOutbox(db)).catch(() => {});
  }, 60_000);
  mail.unref?.();
  const daily = setInterval(() => {
    import("@/lib/jobs/scheduler").then(({ runDueJobs }) => runDueJobs(db)).catch(() => {});
  }, 10 * 60_000);
  daily.unref?.();
  setTimeout(() => {
    import("@/lib/jobs/scheduler").then(({ runDueJobs }) => runDueJobs(db)).catch(() => {});
  }, 30_000).unref?.();
}

/** The one database handle for the process. Always `const db = await getDb()`. */
export function getDb(): Promise<DB> {
  g.__claimsDb!.promise ??= open().catch((e) => {
    g.__claimsDb!.promise = undefined;
    throw e;
  });
  return g.__claimsDb!.promise;
}
