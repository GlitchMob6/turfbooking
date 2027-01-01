import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { marketplaceBookings } from "@/db/schema";
import { reconcileCashfreePaymentCaptured } from "@/lib/cashfree";
import { env, getAppEnv } from "@/lib/env";
import { AppError, jsonError } from "@/lib/http";
import { releaseBookingAllocations } from "@/lib/marketplace/allocation";
import { requireCustomerAuth } from "@/lib/marketplace/auth-guard";
import { assertCustomerOwnsBooking } from "@/lib/marketplace/permissions";

const mockPaySchema = z.object({
  outcome: z.enum(["SUCCESS", "FAIL", "LATE_CAPTURE_AFTER_EXPIRY"]),
});

/**
 * Sandbox/dev-ONLY mock payment settlement route.
 * Independently hard-disabled (404) whenever APP_ENV=production, CASHFREE_ENV=PRODUCTION,
 * or mock mode is inactive. Uses the same reconciliation state machine as the live webhook.
 */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  if (
    getAppEnv() === "production" ||
    process.env.CASHFREE_ENV === "PRODUCTION" ||
    !env.isCashfreeMock
  ) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const auth = await requireCustomerAuth(req, db);
    const booking = await assertCustomerOwnsBooking(db, auth.id, id);
    const body = mockPaySchema.parse(await req.json());
    const now = new Date();

    if (booking.status !== "PENDING_PAYMENT") {
      throw new AppError(
        `Cannot simulate payment in status ${booking.status}.`,
        409,
        "INVALID_STATE_TRANSITION"
      );
    }

    if (body.outcome === "FAIL") {
      const failed = await db.transaction(async (tx) => {
        await releaseBookingAllocations(tx, booking.id);
        const [updated] = await tx
          .update(marketplaceBookings)
          .set({
            status: "PAYMENT_FAILED",
            reservationFeeStatus: "FAILED",
            collectionStatus: "NOT_DUE",
            updatedAt: now,
          })
          .where(eq(marketplaceBookings.id, booking.id))
          .returning();
        return updated!;
      });

      return NextResponse.json({
        paid: false,
        outcome: "MOCK_FAILED",
        booking: failed,
      });
    }

    if (body.outcome === "LATE_CAPTURE_AFTER_EXPIRY") {
      await db.transaction(async (tx) => {
        await releaseBookingAllocations(tx, booking.id);
        await tx
          .update(marketplaceBookings)
          .set({
            status: "PAYMENT_FAILED",
            reservationFeeStatus: "FAILED",
            collectionStatus: "NOT_DUE",
            updatedAt: now,
          })
          .where(eq(marketplaceBookings.id, booking.id));
      });
    }

    const result = await reconcileCashfreePaymentCaptured(db, {
      bookingId: booking.id,
      paidAmountPaise: booking.reservationFeePaise,
      cfPaymentId: `mock_pay_${booking.bookingCode}_${Date.now()}`,
      now,
    });

    return NextResponse.json({
      paid: true,
      outcome: result.outcome,
      booking: result.booking,
    });
  } catch (err) {
    return jsonError(err);
  }
}
