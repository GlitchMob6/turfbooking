import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { packages, venues } from "@/db/schema";
import {
  fetchCashfreeOrderPaymentStatus,
  getOrCreateCashfreeOrder,
} from "@/lib/cashfree";
import { AppError, jsonError } from "@/lib/http";
import { requireCustomerAuth } from "@/lib/marketplace/auth-guard";
import { assertCustomerOwnsBooking } from "@/lib/marketplace/permissions";

/**
 * Safely resumes payment for an existing, unexpired PENDING_PAYMENT booking.
 * - Enforces customer ownership (anti-enumeration 404 for wrong customer).
 * - Never creates a duplicate booking row or allocates slots again.
 * - Rejects expired holds (409 HOLD_EXPIRED), already-paid (409 ALREADY_PAID),
 *   and non-PENDING_PAYMENT states (409 INVALID_STATE_TRANSITION).
 * - Reuses existing active Cashfree order session via getOrCreateCashfreeOrder().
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

    if (booking.reservationFeeStatus === "PAID") {
      throw new AppError(
        "Reservation fee has already been paid for this booking.",
        409,
        "ALREADY_PAID"
      );
    }

    if (booking.status !== "PENDING_PAYMENT") {
      throw new AppError(
        `Cannot resume payment when booking is in status ${booking.status}.`,
        409,
        "INVALID_STATE_TRANSITION"
      );
    }

    if (booking.reservationFeePaise <= 0) {
      throw new AppError(
        "This booking does not require an online reservation fee.",
        409,
        "INVALID_STATE_TRANSITION"
      );
    }

    const now = new Date();
    if (
      booking.checkoutExpiresAt &&
      new Date(booking.checkoutExpiresAt).getTime() <= now.getTime()
    ) {
      throw new AppError(
        "Your payment hold has expired. Please select another slot.",
        409,
        "HOLD_EXPIRED"
      );
    }

    const orderId = `${booking.bookingCode}-FEE`;
    const paymentStatus = await fetchCashfreeOrderPaymentStatus(orderId);
    if (paymentStatus.paid) {
      throw new AppError(
        "Payment has already been captured. Tap Verify Payment on My Bookings to confirm.",
        409,
        "ALREADY_PAID"
      );
    }

    let payment;
    try {
      payment = await getOrCreateCashfreeOrder({
        orderId,
        amountPaise: booking.reservationFeePaise,
        customerId: auth.id,
        customerPhone: auth.phoneE164 ?? booking.customerPhone,
        customerName: auth.username ?? undefined,
      });
    } catch (err) {
      if (err instanceof Error && err.message === "CASHFREE_ORDER_ALREADY_PAID") {
        throw new AppError(
          "Payment has already been captured. Tap Verify Payment on My Bookings to confirm.",
          409,
          "ALREADY_PAID"
        );
      }
      if (err instanceof Error && err.message === "CASHFREE_ORDER_MISMATCH") {
        throw new AppError(
          "Existing payment order does not match this booking. Please contact support.",
          409,
          "ORDER_MISMATCH"
        );
      }
      if (err instanceof Error && err.message === "CASHFREE_ORDER_NOT_RESUMABLE") {
        throw new AppError(
          "Existing payment session is no longer active. Please cancel this hold and select another slot.",
          409,
          "ORDER_NOT_RESUMABLE"
        );
      }
      throw err;
    }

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
        id: booking.id,
        bookingCode: booking.bookingCode,
        venueId: booking.venueId,
        venueName: venue?.name ?? "",
        venueSlug: venue?.slug ?? "",
        venueTimezone: venue?.timezone ?? booking.venueTimezone,
        packageId: booking.packageId,
        packageName: pkg?.name ?? "",
        businessDate: booking.businessDate,
        startAt: booking.startAt,
        endAt: booking.endAt,
        durationMinutes: booking.durationMinutes,
        status: booking.status,
        totalPaise: booking.totalPaise,
        reservationFeePaise: booking.reservationFeePaise,
        remainingDuePaise: booking.remainingDuePaise,
        checkoutExpiresAt: booking.checkoutExpiresAt,
      },
      payment,
    });
  } catch (err) {
    return jsonError(err);
  }
}
