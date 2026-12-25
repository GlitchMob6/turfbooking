import { drizzle as drizzlePg } from "drizzle-orm/postgres-js";
import type { PgDatabase } from "drizzle-orm/pg-core";
import postgres from "postgres";
import * as schema from "./schema";
import { env } from "@/lib/env";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AppDb = PgDatabase<any, typeof schema>;

export interface DbRuntime {
  db: AppDb;
  driver: "postgres" | "pglite";
  hasGistConstraint: boolean;
  executeRaw: (sqlText: string) => Promise<void>;
  close: () => Promise<void>;
}

const globalForDb = globalThis as unknown as {
  __gpDbRuntimePromise?: Promise<DbRuntime>;
};

async function initPostgresRuntime(): Promise<DbRuntime> {
  const client = postgres(env.DATABASE_URL, {
    max: env.isProd ? 10 : 5,
    idle_timeout: 20,
    connect_timeout: 15,
    prepare: false, // Compatible with PgBouncer / Supabase / Neon transaction poolers
  });
  const db = drizzlePg(client, { schema }) as unknown as AppDb;
  return {
    db,
    driver: "postgres",
    hasGistConstraint: true,
    executeRaw: async (sqlText: string) => {
      await client.unsafe(sqlText);
    },
    close: async () => {
      await client.end({ timeout: 5 });
    },
  };
}

async function initPgliteRuntime(): Promise<DbRuntime> {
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

  // Auto-bootstrap schema & default seed on local embedded PGlite if empty
  const { bootstrapDatabase } = await import("./bootstrap");
  const gistActive = await bootstrapDatabase(runtime);
  runtime.hasGistConstraint = gistActive;

  if (process.env.SKIP_AUTO_SEED !== "true") {
    const { seedDatabase } = await import("./seed");
    await seedDatabase(runtime.db, { quiet: true });
  }

  return runtime;
}

export async function getDbRuntime(): Promise<DbRuntime> {
  if (!globalForDb.__gpDbRuntimePromise) {
    globalForDb.__gpDbRuntimePromise = env.hasExternalPostgres
      ? initPostgresRuntime()
      : initPgliteRuntime();
  }
  return globalForDb.__gpDbRuntimePromise;
}

export async function getDb(): Promise<AppDb> {
  const runtime = await getDbRuntime();
  return runtime.db;
}

export async function resetDbRuntimeForTests(): Promise<void> {
  if (globalForDb.__gpDbRuntimePromise) {
    const runtime = await globalForDb.__gpDbRuntimePromise;
    await runtime.close();
    globalForDb.__gpDbRuntimePromise = undefined;
  }
}
