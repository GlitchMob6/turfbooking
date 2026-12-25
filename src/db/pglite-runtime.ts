import * as schema from "./schema";
import type { AppDb, DbRuntime } from "./index";
import { env } from "@/lib/env";

export async function initPgliteRuntime(): Promise<DbRuntime> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle: drizzlePglite } = await import("drizzle-orm/pglite");
  const fs = await import("node:fs");
  const path = await import("node:path");

  const dataDir =
    process.env.PGLITE_DATA_DIR === "memory://"
      ? undefined
      : path.resolve(
          /*turbopackIgnore: true*/ process.cwd(),
          env.PGLITE_DATA_DIR || "./.data/pglite"
        );

  if (dataDir) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const pglite = dataDir ? new PGlite(dataDir) : new PGlite();
  await pglite.waitReady;

  const db = drizzlePglite(pglite, { schema }) as unknown as AppDb;
  const runtime: DbRuntime = {
    db,
    driver: "pglite",
    hasGistConstraint: false,
    executeRaw: async (sqlText: string) => {
      await pglite.exec(sqlText);
    },
    close: async () => {
      await pglite.close();
    },
  };

  const { bootstrapDatabase } = await import("./bootstrap");
  const gistActive = await bootstrapDatabase(runtime);
  runtime.hasGistConstraint = gistActive;

  if (process.env.SKIP_AUTO_SEED !== "true") {
    const { seedDatabase } = await import("./seed");
    await seedDatabase(runtime.db, { quiet: true });
  }

  return runtime;
}
