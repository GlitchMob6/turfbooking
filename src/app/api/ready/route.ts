import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { getDbRuntime } from "@/db";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

/**
 * Readiness endpoint checking critical dependencies without leaking secrets,
 * hostnames, credentials, or internal mock flags.
 * Returns 503 if DB is unreachable or if Redis fails in strict production.
 */
export async function GET(req: Request) {
  const requestId = req.headers.get("x-request-id") ?? undefined;
  let dbReady = false;
  let gistReady = false;
  let redisStatus: "ok" | "unconfigured" | "error" = "unconfigured";

  try {
    const runtime = await getDbRuntime();
    await runtime.db.execute(sql`SELECT 1`);
    dbReady = true;
    gistReady = runtime.hasGistConstraint;
  } catch (err) {
    logger.error(
      "readiness_db_failed",
      { error: err instanceof Error ? err.message : "unknown" },
      requestId
    );
  }

  if (env.hasRedis) {
    try {
      const res = await fetch(`${env.UPSTASH_REDIS_REST_URL}/ping`, {
        method: "GET",
        headers: { Authorization: `Bearer ${env.UPSTASH_REDIS_REST_TOKEN}` },
        cache: "no-store",
      });
      redisStatus = res.ok ? "ok" : "error";
    } catch {
      redisStatus = "error";
    }
  }

  const redisRequired = env.isStrictProduction;
  const ready =
    dbReady && (!redisRequired || redisStatus === "ok") && redisStatus !== "error";

  return NextResponse.json(
    {
      status: ready ? "ready" : "degraded",
      checks: {
        database: dbReady ? "ok" : "error",
        exclusionConstraint: gistReady ? "ok" : "unavailable",
        rateLimiter: redisStatus,
      },
      timestamp: new Date().toISOString(),
    },
    {
      status: ready ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    }
  );
}
