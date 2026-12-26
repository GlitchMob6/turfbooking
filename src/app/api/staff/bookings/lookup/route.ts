import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { marketplaceBookings } from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertVenuePermission } from "@/lib/marketplace/permissions";
import { parseAndVerifyQrPayload } from "@/lib/marketplace/qr";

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

    return NextResponse.json({
      booking,
      actions: {
        canCheckIn:
          booking.status === "APPROVED" ||
          booking.status === "ATTENDANCE_CONFIRMED",
        canComplete: booking.status === "CHECKED_IN",
        canMarkNoShow:
          booking.status === "APPROVED" ||
          booking.status === "ATTENDANCE_CONFIRMED",
      },
    });
  } catch (err) {
    return jsonError(err);
  }
}
