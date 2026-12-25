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

const isCloudflareBuild = process.env.CLOUDFLARE_BUILD === "1";

function isCloudflareWorkerRuntime(): boolean {
  return (
    isCloudflareBuild ||
    (typeof navigator !== "undefined" &&
      navigator.userAgent === "Cloudflare-Workers")
  );
}

async function resolveCloudflareConnectionString(): Promise<string | null> {
  if (!isCloudflareWorkerRuntime()) return null;
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const ctx = await getCloudflareContext({ async: true });
    const cfEnv = ctx?.env as
      | { HYPERDRIVE?: { connectionString?: string }; DATABASE_URL?: string }
      | undefined;
    return cfEnv?.HYPERDRIVE?.connectionString || cfEnv?.DATABASE_URL || null;
  } catch {
    return null;
  }
}

async function createPostgresRuntime(
  connectionString: string,
  options: { max: number }
): Promise<DbRuntime> {
  const client = postgres(connectionString, {
    max: options.max,
    idle_timeout: 20,
    connect_timeout: 15,
    prepare: false, // Required for PgBouncer / Neon / Supabase / Hyperdrive pooling
    fetch_types: false, // Faster cold start & avoids extra round-trip on edge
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

export async function getDbRuntime(): Promise<DbRuntime> {
  // On Cloudflare Workers, NEVER cache TCP sockets across requests in globalThis.
  // Use a lightweight per-request client backed by Hyperdrive pooling (or DATABASE_URL).
  if (isCloudflareWorkerRuntime()) {
    const cfConn =
      (await resolveCloudflareConnectionString()) ||
      process.env.DATABASE_URL?.trim() ||
      "";
    if (!cfConn) {
      throw new Error(
        "Missing PostgreSQL connection string on Cloudflare Workers. Bind HYPERDRIVE or set DATABASE_URL secret."
      );
    }
    return createPostgresRuntime(cfConn, { max: 1 });
  }

  if (!globalForDb.__gpDbRuntimePromise) {
    if (env.hasExternalPostgres) {
      globalForDb.__gpDbRuntimePromise = createPostgresRuntime(env.DATABASE_URL, {
        max: env.isProd ? 10 : 5,
      });
    } else {
      globalForDb.__gpDbRuntimePromise = (async () => {
        const { initPgliteRuntime } = await import("./pglite-runtime");
        return initPgliteRuntime();
      })();
    }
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
