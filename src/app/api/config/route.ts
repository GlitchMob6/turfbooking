import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { jsonError } from "@/lib/http";
import { getPublicPlatformConfig } from "@/lib/marketplace/discovery-service";

export async function GET() {
  try {
    const db = await getDb();
    const config = await getPublicPlatformConfig(db);
    return NextResponse.json(config, {
      headers: {
        "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60",
      },
    });
  } catch (err) {
    return jsonError(err);
  }
}
