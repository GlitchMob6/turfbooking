import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { AppError, jsonError } from "@/lib/http";
import { getVenueAvailability } from "@/lib/marketplace/discovery-service";

export async function GET(
  req: Request,
  ctx: { params: Promise<{ idOrSlug: string }> }
) {
  try {
    const { idOrSlug } = await ctx.params;
    const date = new URL(req.url).searchParams.get("date");
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new AppError("Query parameter 'date' (YYYY-MM-DD) is required.", 400, "VALIDATION_ERROR");
    }
    const db = await getDb();
    const payload = await getVenueAvailability(db, idOrSlug, date);
    return NextResponse.json(payload);
  } catch (err) {
    return jsonError(err);
  }
}
