import { NextResponse } from "next/server";

/**
 * Public liveness endpoint.
 * Intentionally reveals NO internal driver, Redis, mock flag, or secret details.
 * Use /api/ready for authenticated/internal dependency readiness probes.
 */
export async function GET() {
  return NextResponse.json(
    {
      status: "ok",
      timestamp: new Date().toISOString(),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
