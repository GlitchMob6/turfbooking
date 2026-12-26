import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { marketplaceBookings } from "@/db/schema";
import {
  reconcileCashfreePaymentCaptured,
  verifyCashfreeWebhookSignature,
} from "@/lib/cashfree";
import { AppError, jsonError } from "@/lib/http";

/**
 * Authoritative Cashfree webhook endpoint.
 * - Verifies HMAC-SHA256 signature & timestamp skew (±5m) against RAW body.
 * - NEVER auto-approves a booking: valid captures move PENDING_PAYMENT -> PENDING_APPROVAL.
 * - Late/invalid captures trigger REFUND_PENDING 100%.
 */
export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    const valid = verifyCashfreeWebhookSignature({
      rawBody,
      timestampHeader: req.headers.get("x-webhook-timestamp"),
      signatureHeader: req.headers.get("x-webhook-signature"),
    });
    if (!valid) {
      throw new AppError("Invalid Cashfree webhook signature.", 401, "UNAUTHORIZED");
    }

    const payload = JSON.parse(rawBody) as {
      type?: string;
      data?: {
        order?: { order_id?: string };
        payment?: {
          cf_payment_id?: string | number;
          payment_amount?: number;
          payment_status?: string;
        };
      };
    };

    if (
      payload.type === "PAYMENT_SUCCESS_WEBHOOK" &&
      payload.data?.payment?.payment_status === "SUCCESS"
    ) {
      const orderId = payload.data.order?.order_id ?? "";
      // Format created by POST /api/marketplace/bookings: "<bookingCode>-FEE"
      const bookingCode = orderId.endsWith("-FEE") ? orderId.slice(0, -4) : orderId;
      const cfPaymentId = String(payload.data.payment.cf_payment_id ?? "");
      const paidAmountPaise = Math.round(
        Number(payload.data.payment.payment_amount ?? 0) * 100
      );

      if (!bookingCode || !cfPaymentId || paidAmountPaise <= 0) {
        return NextResponse.json({ ignored: true });
      }

      const db = await getDb();
      const [booking] = await db
        .select({ id: marketplaceBookings.id })
        .from(marketplaceBookings)
        .where(eq(marketplaceBookings.bookingCode, bookingCode));
      if (!booking) {
        return NextResponse.json({ ignored: true });
      }

      const result = await reconcileCashfreePaymentCaptured(db, {
        bookingId: booking.id,
        paidAmountPaise,
        cfPaymentId,
      });

      return NextResponse.json({ received: true, outcome: result.outcome });
    }

    return NextResponse.json({ received: true, ignored: true });
  } catch (err) {
    return jsonError(err);
  }
}
