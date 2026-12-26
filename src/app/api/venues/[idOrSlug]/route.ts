import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { jsonError } from "@/lib/http";
import { getPublicVenueDetail } from "@/lib/marketplace/discovery-service";

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ idOrSlug: string }> }
) {
  try {
    const { idOrSlug } = await ctx.params;
    const db = await getDb();
    const detail = await getPublicVenueDetail(db, idOrSlug);
    return NextResponse.json(detail);
  } catch (err) {
    return jsonError(err);
  }
}
