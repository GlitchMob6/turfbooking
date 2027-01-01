import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { packages, venues } from "@/db/schema";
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
    const [[venue], [pkg]] = await Promise.all([
      db
        .select({
          name: venues.name,
          slug: venues.slug,
          timezone: venues.timezone,
        })
        .from(venues)
        .where(eq(venues.id, booking.venueId)),
      db
        .select({ name: packages.name })
        .from(packages)
        .where(eq(packages.id, booking.packageId)),
    ]);

    return NextResponse.json({
      booking: {
        ...booking,
        venueName: venue?.name ?? "",
        venueSlug: venue?.slug ?? "",
        venueTimezone: venue?.timezone ?? booking.venueTimezone,
        packageName: pkg?.name ?? "",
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
