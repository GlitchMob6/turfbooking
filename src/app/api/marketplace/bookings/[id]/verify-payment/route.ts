import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { auditLogs } from "@/db/schema";
import {
  ensureRefundAttempt,
  fetchCashfreeOrderPaymentStatus,
  reconcileCashfreePaymentCaptured,
} from "@/lib/cashfree";
import { AppError, jsonError } from "@/lib/http";
import { requireCustomerAuth } from "@/lib/marketplace/auth-guard";
import { assertCustomerOwnsBooking } from "@/lib/marketplace/permissions";
import { signBookingQrPayload } from "@/lib/marketplace/qr";

/**
 * Verifies a reservation-fee payment against Cashfree PG (same validation &
 * state machine as the authoritative webhook).
 * CRITICAL INVARIANT: Payment capture moves PENDING_PAYMENT -> PENDING_APPROVAL,
 * never APPROVED. Currency/amount mismatches are rejected & audited.
 * Late capture triggers REFUND_PENDING (100% refund) + idempotent refund_attempts.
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

    const now = new Date();
    const currency = (check.currency ?? "").toUpperCase();
    if (currency !== "INR") {
      await db.insert(auditLogs).values({
        actorType: "SYSTEM",
        actorLabel: "CASHFREE_VERIFY",
        action: "PAYMENT_CURRENCY_MISMATCH",
        entityType: "marketplace_booking",
        entityId: booking.id,
        afterJson: { orderId, currency, cfPaymentId: check.cfPaymentId },
        createdAt: now,
      });
      throw new AppError(
        "Payment currency mismatch. Contact support with your booking code.",
        409,
        "CURRENCY_MISMATCH"
      );
    }

    if (
      booking.reservationFeePaise <= 0 ||
      check.paidAmountPaise !== booking.reservationFeePaise
    ) {
      await db.insert(auditLogs).values({
        actorType: "SYSTEM",
        actorLabel: "CASHFREE_VERIFY",
        action: "PAYMENT_AMOUNT_MISMATCH",
        entityType: "marketplace_booking",
        entityId: booking.id,
        afterJson: {
          orderId,
          expectedPaise: booking.reservationFeePaise,
          paidAmountPaise: check.paidAmountPaise,
          cfPaymentId: check.cfPaymentId,
        },
        createdAt: now,
      });
      throw new AppError(
        "Payment amount mismatch. Contact support with your booking code.",
        409,
        "AMOUNT_MISMATCH"
      );
    }

    const reconciled = await reconcileCashfreePaymentCaptured(db, {
      bookingId: booking.id,
      paidAmountPaise: check.paidAmountPaise,
      cfPaymentId: check.cfPaymentId,
      now,
    });

    if (reconciled.outcome === "LATE_CAPTURE_REFUND_PENDING") {
      await ensureRefundAttempt(db, {
        bookingId: booking.id,
        orderId,
        amountPaise: check.paidAmountPaise,
        reasonCode: "late_capture",
        reason: "Late payment capture detected during verify-payment",
        now,
      });
    }

    return NextResponse.json({
      paid: true,
      outcome: reconciled.outcome,
      booking: reconciled.booking,
    });
  } catch (err) {
    return jsonError(err);
  }
}
