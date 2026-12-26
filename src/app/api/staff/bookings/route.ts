import { NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { marketplaceBookings } from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertVenuePermission } from "@/lib/marketplace/permissions";

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const venueId = url.searchParams.get("venueId");
    const date = url.searchParams.get("date");
    if (!venueId) {
      throw new AppError("Query parameter 'venueId' is required.", 400, "VALIDATION_ERROR");
    }

    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    await assertVenuePermission(db, actor, venueId, "bookings.view");

    const conditions = [eq(marketplaceBookings.venueId, venueId)];
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      conditions.push(eq(marketplaceBookings.businessDate, date));
    }

    const items = await db
      .select()
      .from(marketplaceBookings)
      .where(and(...conditions))
      .orderBy(asc(marketplaceBookings.startAt))
      .limit(200);

    return NextResponse.json({ items });
  } catch (err) {
    return jsonError(err);
  }
}
