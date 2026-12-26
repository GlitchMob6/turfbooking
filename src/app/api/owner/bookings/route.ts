import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { marketplaceBookings } from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertVenuePermission } from "@/lib/marketplace/permissions";

export async function GET(req: Request) {
  try {
    const venueId = new URL(req.url).searchParams.get("venueId");
    if (!venueId) {
      throw new AppError("Query parameter 'venueId' is required.", 400, "VALIDATION_ERROR");
    }
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    await assertVenuePermission(db, actor, venueId, "bookings.view");

    const items = await db
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.venueId, venueId))
      .orderBy(desc(marketplaceBookings.createdAt))
      .limit(100);

    return NextResponse.json({ items });
  } catch (err) {
    return jsonError(err);
  }
}
