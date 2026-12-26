import { NextResponse } from "next/server";
import { getDb } from "@/db";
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

    return NextResponse.json({
      booking: {
        ...booking,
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
