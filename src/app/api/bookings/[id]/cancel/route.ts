import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { bookings, groundAllocations, payments } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { getSystemSettings } from "@/lib/settings";
import { issueRazorpayRefund } from "@/lib/razorpay";
import { invalidateAvailability } from "@/lib/cache";
import { writeAuditLog } from "@/lib/audit";
import { getClientIp } from "@/lib/utils";
import { AppError, assertLegacyRoutesEnabled, assertSameOrigin, jsonError } from "@/lib/http";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    assertLegacyRoutesEnabled();
    assertSameOrigin(req);
    const user = await getCurrentUser();
    if (!user) throw new AppError("Please sign in.", 401, "UNAUTHORIZED");

    const { id } = await context.params;
    const db = await getDb();
    const settings = await getSystemSettings(db);
    const now = new Date();

    const [booking] = await db.select().from(bookings).where(eq(bookings.id, id));
    if (!booking || booking.userId !== user.id) {
      throw new AppError("Booking not found.", 404, "NOT_FOUND");
    }

    if (!["HOLD", "CONFIRMED"].includes(booking.status)) {
      throw new AppError(
        `Booking cannot be cancelled in ${booking.status} state.`,
        400,
        "CANNOT_CANCEL"
      );
    }

    const cutoffMs = settings.cancel_cutoff_hours * 60 * 60 * 1000;
    const msBeforeStart = booking.startAt.getTime() - now.getTime();
    if (booking.status === "CONFIRMED" && msBeforeStart < cutoffMs) {
      throw new AppError(
        `Self-cancellation is only allowed at least ${settings.cancel_cutoff_hours} hours before slot start. Contact turf staff for assistance.`,
        400,
        "CUTOFF_PASSED"
      );
    }

    let refundAmountPaise = 0;
    let refundId: string | null = null;
    let nextPaymentStatus = booking.paymentStatus;

    if (booking.paymentStatus === "PAID" && booking.paymentMethod === "RAZORPAY") {
      const [capturedPayment] = await db
        .select()
        .from(payments)
        .where(and(eq(payments.bookingId, booking.id), eq(payments.status, "CAPTURED")));

      if (capturedPayment?.razorpayPaymentId) {
        const feeMultiplier = Math.max(0, 100 - settings.refund_fee_percent) / 100;
        refundAmountPaise = Math.round((capturedPayment.amountPaise * feeMultiplier) / 100) * 100;
        if (refundAmountPaise > 0) {
          const refund = await issueRazorpayRefund({
            paymentId: capturedPayment.razorpayPaymentId,
            amountPaise: refundAmountPaise,
            notes: { bookingCode: booking.bookingCode, cancelledBy: "USER" },
          });
          refundId = refund.id;
          nextPaymentStatus =
            refundAmountPaise < capturedPayment.amountPaise
              ? "PARTIAL_REFUND"
              : "REFUNDED";

          await db
            .update(payments)
            .set({
              status: nextPaymentStatus,
              refundAmountPaise,
              razorpayRefundId: refund.id,
            })
            .where(eq(payments.id, capturedPayment.id));
        }
      }
    }

    await db.transaction(async (tx) => {
      await tx
        .update(bookings)
        .set({
          status: "CANCELLED",
          paymentStatus: nextPaymentStatus,
          cancelledAt: now,
          cancelledReason: "Cancelled by player",
          updatedAt: now,
        })
        .where(eq(bookings.id, booking.id));

      await tx
        .update(groundAllocations)
        .set({ isActive: false })
        .where(eq(groundAllocations.bookingId, booking.id));

      await writeAuditLog(tx as unknown as typeof db, {
        actorType: "USER",
        actorId: user.id,
        actorLabel: `${user.username ?? "Player"} (${user.phoneE164})`,
        action: "BOOKING_SELF_CANCELLED",
        entityType: "booking",
        entityId: booking.id,
        beforeJson: { status: booking.status, paymentStatus: booking.paymentStatus },
        afterJson: { status: "CANCELLED", refundAmountPaise, refundId },
        ip: getClientIp(req),
      });
    });

    await invalidateAvailability(booking.businessDate);

    return NextResponse.json({
      ok: true,
      status: "CANCELLED",
      paymentStatus: nextPaymentStatus,
      refundAmountPaise,
      refundId,
    });
  } catch (err) {
    return jsonError(err);
  }
}
