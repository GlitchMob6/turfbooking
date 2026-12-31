import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { bookings, groundAllocations, payments } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { verifyRazorpayPaymentSignature } from "@/lib/razorpay";
import { invalidateAvailability } from "@/lib/cache";
import { writeAuditLog } from "@/lib/audit";
import { getClientIp } from "@/lib/utils";
import { AppError, assertLegacyRoutesEnabled, assertSameOrigin, jsonError } from "@/lib/http";

const verifySchema = z.object({
  razorpayOrderId: z.string().min(4),
  razorpayPaymentId: z.string().min(4),
  razorpaySignature: z.string().min(4),
});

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
    const body = verifySchema.parse(await req.json());
    const db = await getDb();

    const [booking] = await db.select().from(bookings).where(eq(bookings.id, id));
    if (!booking || booking.userId !== user.id) {
      throw new AppError("Booking not found.", 404, "NOT_FOUND");
    }

    if (booking.status === "CONFIRMED" && booking.paymentStatus === "PAID") {
      return NextResponse.json({ ok: true, booking, alreadyConfirmed: true });
    }

    const [payment] = await db
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.bookingId, booking.id),
          eq(payments.razorpayOrderId, body.razorpayOrderId)
        )
      );

    if (!payment) {
      throw new AppError("Payment order mismatch.", 400, "ORDER_MISMATCH");
    }

    const valid = verifyRazorpayPaymentSignature({
      orderId: body.razorpayOrderId,
      paymentId: body.razorpayPaymentId,
      signature: body.razorpaySignature,
    });
    if (!valid) {
      throw new AppError("Invalid payment signature.", 400, "SIGNATURE_INVALID");
    }

    const now = new Date();
    const updatedBooking = await db.transaction(async (tx) => {
      await tx
        .update(payments)
        .set({
          razorpayPaymentId: body.razorpayPaymentId,
          status: "CAPTURED",
          paidAt: now,
        })
        .where(eq(payments.id, payment.id));

      const [updated] = await tx
        .update(bookings)
        .set({
          status: "CONFIRMED",
          paymentStatus: "PAID",
          holdExpiresAt: null,
          updatedAt: now,
        })
        .where(eq(bookings.id, booking.id))
        .returning();

      await tx
        .update(groundAllocations)
        .set({ isActive: true })
        .where(eq(groundAllocations.bookingId, booking.id));

      await writeAuditLog(tx as unknown as typeof db, {
        actorType: "USER",
        actorId: user.id,
        actorLabel: `${user.username ?? "Player"} (${user.phoneE164})`,
        action: "BOOKING_PAYMENT_VERIFIED",
        entityType: "booking",
        entityId: booking.id,
        afterJson: {
          razorpayPaymentId: body.razorpayPaymentId,
          amountPaise: payment.amountPaise,
        },
        ip: getClientIp(req),
      });

      return updated!;
    });

    await invalidateAvailability(booking.businessDate);
    return NextResponse.json({ ok: true, booking: updatedBooking });
  } catch (err) {
    return jsonError(err);
  }
}
