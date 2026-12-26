import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { reviews } from "@/db/schema";
import { jsonError } from "@/lib/http";
import { findActiveVenueByIdOrSlug } from "@/lib/marketplace/discovery-service";

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ idOrSlug: string }> }
) {
  try {
    const { idOrSlug } = await ctx.params;
    const db = await getDb();
    const venue = await findActiveVenueByIdOrSlug(db, idOrSlug);
    const items = await db
      .select()
      .from(reviews)
      .where(eq(reviews.venueId, venue.id))
      .orderBy(desc(reviews.createdAt))
      .limit(50);

    return NextResponse.json({
      venueId: venue.id,
      ratingAvg: Number(venue.ratingAvg),
      ratingCount: venue.ratingCount,
      items,
    });
  } catch (err) {
    return jsonError(err);
  }
}
