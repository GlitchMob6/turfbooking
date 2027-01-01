import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { bookings, groundAllocations, payments } from "@/db/schema";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { adminRefundSchema } from "@/lib/validation";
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
    const admin = await getCurrentAdmin();
    if (!admin) throw new AppError("Unauthorized", 401, "UNAUTHORIZED");
    if (admin.role !== "SUPER_ADMIN") {
      throw new AppError("Only Super Admin can issue refunds.", 403, "FORBIDDEN");
    }

    const { id } = await context.params;
    const body = adminRefundSchema.parse(await req.json());
    const db = await getDb();

    const [booking] = await db.select().from(bookings).where(eq(bookings.id, id));
    if (!booking) throw new AppError("Booking not found.", 404, "NOT_FOUND");

    const [captured] = await db
      .select()
      .from(payments)
      .where(and(eq(payments.bookingId, booking.id), eq(payments.status, "CAPTURED")));

    if (!captured) {
      throw new AppError("No captured payment found to refund.", 400, "NO_PAYMENT");
    }

    const amountPaise = body.amountPaise ?? captured.amountPaise;
    if (amountPaise > captured.amountPaise) {
      throw new AppError("Refund amount exceeds captured payment.", 400, "INVALID_AMOUNT");
    }

    let refundId: string | null = null;
    if (captured.provider === "RAZORPAY" && captured.razorpayPaymentId) {
      const rfnd = await issueRazorpayRefund({
        paymentId: captured.razorpayPaymentId,
        amountPaise,
        notes: { bookingCode: booking.bookingCode, reason: body.reason },
      });
      refundId = rfnd.id;
    }

    const nextPaymentStatus =
      amountPaise < captured.amountPaise ? "PARTIAL_REFUND" : "REFUNDED";
    const now = new Date();

    await db.transaction(async (tx) => {
      await tx
        .update(payments)
        .set({
          status: nextPaymentStatus,
          refundAmountPaise: amountPaise,
          razorpayRefundId: refundId,
        })
        .where(eq(payments.id, captured.id));

      await tx
        .update(bookings)
        .set({
          status: "CANCELLED",
          paymentStatus: nextPaymentStatus,
          cancelledAt: booking.cancelledAt ?? now,
          cancelledReason: body.reason,
          updatedAt: now,
        })
        .where(eq(bookings.id, booking.id));

      await tx
        .update(groundAllocations)
        .set({ isActive: false })
        .where(eq(groundAllocations.bookingId, booking.id));

      await writeAuditLog(tx as unknown as typeof db, {
        actorType: "ADMIN",
        actorId: admin.id,
        actorLabel: `${admin.name} (${admin.role})`,
        action: "BOOKING_REFUNDED",
        entityType: "booking",
        entityId: booking.id,
        afterJson: { amountPaise, nextPaymentStatus, refundId, reason: body.reason },
        ip: getClientIp(req),
      });
    });

    await invalidateAvailability(booking.businessDate);
    return NextResponse.json({
      ok: true,
      refundId,
      refundAmountPaise: amountPaise,
      paymentStatus: nextPaymentStatus,
    });
  } catch (err) {
    return jsonError(err);
  }
}
