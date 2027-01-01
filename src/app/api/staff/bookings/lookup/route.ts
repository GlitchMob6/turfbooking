import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { marketplaceBookings, packages, venues } from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertVenuePermission } from "@/lib/marketplace/permissions";
import { parseAndVerifyQrPayload } from "@/lib/marketplace/qr";

// Matches EARLY_CHECK_IN_WINDOW_MINUTES in src/lib/marketplace/booking-lifecycle.ts (Decision #8)
const EARLY_CHECK_IN_WINDOW_MINUTES = 30;

const lookupSchema = z
  .object({
    qrPayload: z.string().trim().max(120).optional(),
    bookingCode: z.string().trim().max(32).optional(),
  })
  .refine((v) => Boolean(v.qrPayload || v.bookingCode), {
    message: "Provide either qrPayload or bookingCode.",
  });

export async function POST(req: Request) {
  try {
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    const body = lookupSchema.parse(await req.json());

    let bookingCode = "";
    if (body.qrPayload) {
      const parsed = parseAndVerifyQrPayload(body.qrPayload);
      if (!parsed.valid) {
        throw new AppError(parsed.reason, 400, "VALIDATION_ERROR");
      }
      bookingCode = parsed.bookingCode;
    } else {
      bookingCode = body.bookingCode!.toUpperCase();
    }

    const [booking] = await db
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.bookingCode, bookingCode));
    if (!booking) {
      throw new AppError("Booking not found.", 404, "NOT_FOUND");
    }

    // Strict multi-tenant venue + permission scope check
    await assertVenuePermission(db, actor, booking.venueId, "checkin.qr");

    const [[venue], [pkg]] = await Promise.all([
      db
        .select({
          timezone: venues.timezone,
          lateArrivalGraceMinutes: venues.lateArrivalGraceMinutes,
        })
        .from(venues)
        .where(eq(venues.id, booking.venueId)),
      db
        .select({ name: packages.name })
        .from(packages)
        .where(
          and(
            eq(packages.id, booking.packageId),
            eq(packages.venueId, booking.venueId)
          )
        ),
    ]);

    const now = new Date();
    const graceMinutes = Math.max(0, venue?.lateArrivalGraceMinutes ?? 15);
    const earliestMs =
      booking.startAt.getTime() - EARLY_CHECK_IN_WINDOW_MINUTES * 60_000;
    const latestMs = booking.endAt.getTime() + graceMinutes * 60_000;
    const alreadyCheckedIn =
      booking.status === "CHECKED_IN" || Boolean(booking.checkedInAt);
    const checkInEligibleStatus =
      booking.status === "APPROVED" ||
      booking.status === "ATTENDANCE_CONFIRMED";
    const tooEarly = now.getTime() < earliestMs;
    const expired = now.getTime() > latestMs;
    const withinWindow = !tooEarly && !expired;

    return NextResponse.json({
      booking: {
        ...booking,
        packageName: pkg?.name ?? null,
      },
      packageName: pkg?.name ?? null,
      venueTimezone: venue?.timezone ?? "Asia/Kolkata",
      checkInWindow: {
        earliestAt: new Date(earliestMs).toISOString(),
        latestAt: new Date(latestMs).toISOString(),
        earlyWindowMinutes: EARLY_CHECK_IN_WINDOW_MINUTES,
        lateArrivalGraceMinutes: graceMinutes,
        tooEarly,
        expired,
        alreadyCheckedIn,
        withinWindow,
        canCheckInNow:
          checkInEligibleStatus && !alreadyCheckedIn && withinWindow,
      },
      actions: {
        canCheckIn: checkInEligibleStatus,
        canComplete: booking.status === "CHECKED_IN",
        canMarkNoShow: checkInEligibleStatus,
      },
    });
  } catch (err) {
    return jsonError(err);
  }
}
