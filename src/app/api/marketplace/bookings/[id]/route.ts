import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { venues } from "@/db/schema";
import { jsonError } from "@/lib/http";
import { requireCustomerAuth } from "@/lib/marketplace/auth-guard";
import { assertCustomerOwnsBooking } from "@/lib/marketplace/permissions";
import { signBookingQrPayload } from "@/lib/marketplace/qr";

export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const auth = await requireCustomerAuth(req, db);
    const booking = await assertCustomerOwnsBooking(db, auth.id, id);
    const [venue] = await db
      .select({ name: venues.name, slug: venues.slug })
      .from(venues)
      .where(eq(venues.id, booking.venueId));

    return NextResponse.json({
      booking: {
        ...booking,
        venueName: venue?.name ?? "",
        venueSlug: venue?.slug ?? "",
        qrPayload:
          booking.status === "APPROVED" ||
          booking.status === "ATTENDANCE_CONFIRMED" ||
          booking.status === "CHECKED_IN"
            ? signBookingQrPayload(booking.bookingCode)
            : null,
      },
    });
  } catch (err) {
    return jsonError(err);
  }
}
