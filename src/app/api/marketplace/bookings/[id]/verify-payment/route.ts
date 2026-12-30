import { NextResponse } from "next/server";
import { getDb } from "@/db";
import {
  fetchCashfreeOrderPaymentStatus,
  reconcileCashfreePaymentCaptured,
} from "@/lib/cashfree";
import { jsonError } from "@/lib/http";
import { requireCustomerAuth } from "@/lib/marketplace/auth-guard";
import { assertCustomerOwnsBooking } from "@/lib/marketplace/permissions";
import { signBookingQrPayload } from "@/lib/marketplace/qr";

/**
 * Verifies a reservation-fee payment against Cashfree PG (same state machine
 * as the authoritative webhook).
 * CRITICAL INVARIANT: Payment capture moves PENDING_PAYMENT -> PENDING_APPROVAL,
 * never APPROVED. Late capture triggers REFUND_PENDING (100% refund).
 */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const auth = await requireCustomerAuth(req, db);
    const booking = await assertCustomerOwnsBooking(db, auth.id, id);

    // Already processed / past PENDING_PAYMENT -> return idempotently
    if (booking.status !== "PENDING_PAYMENT") {
      return NextResponse.json({
        paid: booking.reservationFeeStatus === "PAID",
        outcome: "ALREADY_SETTLED",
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
    }

    const orderId = `${booking.bookingCode}-FEE`;
    const check = await fetchCashfreeOrderPaymentStatus(orderId);
    if (!check.paid || !check.cfPaymentId || !check.paidAmountPaise) {
      return NextResponse.json({
        paid: false,
        outcome: check.mock ? "MOCK_AWAITING_ACTION" : "NOT_CAPTURED_YET",
        booking,
      });
    }

    const reconciled = await reconcileCashfreePaymentCaptured(db, {
      bookingId: booking.id,
      paidAmountPaise: check.paidAmountPaise,
      cfPaymentId: check.cfPaymentId,
    });

    return NextResponse.json({
      paid: true,
      outcome: reconciled.outcome,
      booking: reconciled.booking,
    });
  } catch (err) {
    return jsonError(err);
  }
}
