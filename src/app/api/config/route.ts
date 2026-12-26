import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { jsonError } from "@/lib/http";
import { getPublicPlatformConfig } from "@/lib/marketplace/discovery-service";

export async function GET() {
  try {
    const db = await getDb();
    const config = await getPublicPlatformConfig(db);
    return NextResponse.json(config);
  } catch (err) {
    return jsonError(err);
  }
}
