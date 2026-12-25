import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { getDbRuntime } from "@/db";
import { env } from "@/lib/env";

export async function GET() {
  try {
    const runtime = await getDbRuntime();
    await runtime.db.execute(sql`SELECT 1`);
    return NextResponse.json({
      status: "ok",
      driver: runtime.driver,
      hasGistConstraint: runtime.hasGistConstraint,
      redisConfigured: env.hasRedis,
      razorpayMock: env.isRazorpayMock,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error("[HEALTHCHECK]", err);
    return NextResponse.json({ status: "error" }, { status: 503 });
  }
}
