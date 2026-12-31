import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  auditLogs,
  marketplaceBookings,
  refundAttempts,
  webhookEvents,
} from "@/db/schema";
import {
  ensureRefundAttempt,
  reconcileCashfreePaymentCaptured,
  verifyCashfreeWebhookSignature,
} from "@/lib/cashfree";
import { AppError, jsonError } from "@/lib/http";

function sha256Hex(input: string): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

/**
 * Authoritative Cashfree PG 2023-08-01 webhook endpoint.
 * - Cashfree PG 2023-08-01 payloads have NO generic event_id field; deduplication
 *   uses a SHA-256 composite key over (provider, type, order_id, cf_payment_id/cf_refund_id, status).
 * - Verifies HMAC-SHA256 signature & timestamp skew (±5m) against RAW body.
 * - Enforces INR currency and exact reservation-fee amount match.
 * - Out-of-order stale PAYMENT_FAILED_WEBHOOK NEVER downgrades a captured payment.
 * - Late captures after expiry/reject/cancel NEVER reactivate; queue idempotent refund_attempts.
 * - NEVER auto-approves a booking: valid captures move PENDING_PAYMENT -> PENDING_APPROVAL.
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
      event_time?: string;
      data?: {
        order?: { order_id?: string; order_currency?: string };
        payment?: {
          cf_payment_id?: string | number;
          payment_amount?: number;
          payment_currency?: string;
          payment_status?: string;
        };
        refund?: {
          cf_refund_id?: string | number;
          refund_id?: string;
          refund_amount?: number;
          refund_currency?: string;
          refund_status?: string;
          order_id?: string;
        };
      };
    };

    const eventType = String(payload.type ?? "UNKNOWN").trim();
    const orderId = String(
      payload.data?.order?.order_id ?? payload.data?.refund?.order_id ?? ""
    ).trim();
    const cfPaymentId = payload.data?.payment?.cf_payment_id
      ? String(payload.data.payment.cf_payment_id)
      : "";
    const paymentStatus = String(
      payload.data?.payment?.payment_status ??
        payload.data?.refund?.refund_status ??
        ""
    ).trim();
    const cfRefundId = payload.data?.refund?.cf_refund_id
      ? String(payload.data.refund.cf_refund_id)
      : String(payload.data?.refund?.refund_id ?? "");
    const eventTimeParsed = payload.event_time ? new Date(payload.event_time) : null;
    const eventTime =
      eventTimeParsed && !Number.isNaN(eventTimeParsed.getTime())
        ? eventTimeParsed
        : null;

    const payloadHash = sha256Hex(rawBody);
    const dedupeMaterial =
      eventType === "REFUND_STATUS_WEBHOOK"
        ? `CASHFREE:${eventType}:${orderId}:${cfRefundId}:${paymentStatus}`
        : cfPaymentId
          ? `CASHFREE:${eventType}:${orderId}:${cfPaymentId}:${paymentStatus}`
          : `CASHFREE:${eventType}:${orderId}:${payloadHash}`;
    const dedupeKey = sha256Hex(dedupeMaterial);

    const db = await getDb();
    const now = new Date();

    // Persistent composite deduplication gate
    const inserted = await db
      .insert(webhookEvents)
      .values({
        dedupeKey,
        provider: "CASHFREE",
        eventType,
        orderId: orderId || null,
        cfPaymentId: cfPaymentId || cfRefundId || null,
        paymentStatus: paymentStatus || null,
        eventTime,
        payloadHash,
        attemptCount: 1,
        status: "RECEIVED",
        receivedAt: now,
      })
      .onConflictDoNothing({ target: webhookEvents.dedupeKey })
      .returning({ id: webhookEvents.id });

    if (inserted.length === 0) {
      await db
        .update(webhookEvents)
        .set({ attemptCount: sql`${webhookEvents.attemptCount} + 1` })
        .where(eq(webhookEvents.dedupeKey, dedupeKey));
      return NextResponse.json({ received: true, deduplicated: true });
    }

    const eventRowId = inserted[0]!.id;
    const finalizeEvent = async (
      status: "PROCESSED" | "IGNORED" | "MISMATCH" | "FAILED",
      errorCode?: string
    ) => {
      await db
        .update(webhookEvents)
        .set({ status, errorCode: errorCode ?? null, processedAt: new Date() })
        .where(eq(webhookEvents.id, eventRowId));
    };

    if (eventType === "PAYMENT_SUCCESS_WEBHOOK" && paymentStatus === "SUCCESS") {
      const bookingCode = orderId.endsWith("-FEE") ? orderId.slice(0, -4) : orderId;
      const paidAmountPaise = Math.round(
        Number(payload.data?.payment?.payment_amount ?? 0) * 100
      );
      const paymentCurrency = String(
        payload.data?.payment?.payment_currency ?? ""
      ).toUpperCase();
      const orderCurrency = String(
        payload.data?.order?.order_currency ?? ""
      ).toUpperCase();

      if (!bookingCode || !cfPaymentId || paidAmountPaise <= 0) {
        await finalizeEvent("IGNORED", "INCOMPLETE_PAYLOAD");
        return NextResponse.json({ received: true, ignored: true });
      }

      if (
        paymentCurrency !== "INR" ||
        (orderCurrency && orderCurrency !== "INR")
      ) {
        await finalizeEvent("MISMATCH", "CURRENCY_MISMATCH");
        await db.insert(auditLogs).values({
          actorType: "SYSTEM",
          actorLabel: "CASHFREE_WEBHOOK",
          action: "PAYMENT_CURRENCY_MISMATCH",
          entityType: "webhook_event",
          entityId: eventRowId,
          afterJson: { orderId, paymentCurrency, orderCurrency },
          createdAt: now,
        });
        return NextResponse.json({ received: true, outcome: "CURRENCY_MISMATCH" });
      }

      const [booking] = await db
        .select({
          id: marketplaceBookings.id,
          reservationFeePaise: marketplaceBookings.reservationFeePaise,
          bookingCode: marketplaceBookings.bookingCode,
        })
        .from(marketplaceBookings)
        .where(eq(marketplaceBookings.bookingCode, bookingCode));

      if (!booking) {
        await finalizeEvent("IGNORED", "BOOKING_NOT_FOUND");
        return NextResponse.json({ received: true, ignored: true });
      }

      if (
        booking.reservationFeePaise > 0 &&
        paidAmountPaise !== booking.reservationFeePaise
      ) {
        await finalizeEvent("MISMATCH", "AMOUNT_MISMATCH");
        await db.insert(auditLogs).values({
          actorType: "SYSTEM",
          actorLabel: "CASHFREE_WEBHOOK",
          action: "PAYMENT_AMOUNT_MISMATCH",
          entityType: "marketplace_booking",
          entityId: booking.id,
          afterJson: {
            expectedPaise: booking.reservationFeePaise,
            paidAmountPaise,
            cfPaymentId,
          },
          createdAt: now,
        });
        return NextResponse.json({ received: true, outcome: "AMOUNT_MISMATCH" });
      }

      const result = await reconcileCashfreePaymentCaptured(db, {
        bookingId: booking.id,
        paidAmountPaise,
        cfPaymentId,
        now,
      });

      if (result.outcome === "LATE_CAPTURE_REFUND_PENDING") {
        await ensureRefundAttempt(db, {
          bookingId: booking.id,
          orderId,
          amountPaise: paidAmountPaise,
          reasonCode: "late_capture",
          reason: "Late payment capture after booking expired/rejected/cancelled",
          now,
        });
      }

      await finalizeEvent("PROCESSED");
      return NextResponse.json({ received: true, outcome: result.outcome });
    }

    if (eventType === "PAYMENT_FAILED_WEBHOOK") {
      const bookingCode = orderId.endsWith("-FEE") ? orderId.slice(0, -4) : orderId;
      if (bookingCode) {
        const [booking] = await db
          .select({
            id: marketplaceBookings.id,
            status: marketplaceBookings.status,
            reservationFeeStatus: marketplaceBookings.reservationFeeStatus,
          })
          .from(marketplaceBookings)
          .where(eq(marketplaceBookings.bookingCode, bookingCode));
        if (
          booking &&
          (["PAID", "REFUND_PENDING", "PARTIAL_REFUND", "REFUNDED"].includes(
            booking.reservationFeeStatus
          ) ||
            booking.status !== "PENDING_PAYMENT")
        ) {
          // Out-of-order stale failure event must NEVER downgrade a successful payment
          await finalizeEvent("IGNORED", "STALE_FAILURE_AFTER_SUCCESS");
          return NextResponse.json({
            received: true,
            ignored: true,
            outcome: "STALE_FAILURE_IGNORED",
          });
        }
      }
      await finalizeEvent("PROCESSED");
      return NextResponse.json({ received: true, outcome: "FAILURE_RECORDED" });
    }

    if (eventType === "REFUND_STATUS_WEBHOOK" && payload.data?.refund) {
      const refundId = String(payload.data.refund.refund_id ?? "").trim();
      const refundStatus = String(
        payload.data.refund.refund_status ?? ""
      ).toUpperCase();
      if (refundId) {
        const [attempt] = await db
          .select()
          .from(refundAttempts)
          .where(eq(refundAttempts.refundId, refundId));
        if (attempt) {
          const nextAttemptStatus =
            refundStatus === "SUCCESS"
              ? "SUCCEEDED"
              : refundStatus === "FAILED" || refundStatus === "CANCELLED"
                ? "FAILED"
                : "PROCESSING";
          await db
            .update(refundAttempts)
            .set({
              cfRefundId: cfRefundId || attempt.cfRefundId,
              status: nextAttemptStatus,
              lastCheckedAt: now,
              updatedAt: now,
            })
            .where(eq(refundAttempts.id, attempt.id));

          if (nextAttemptStatus === "SUCCEEDED") {
            const [booking] = await db
              .select({ reservationFeePaise: marketplaceBookings.reservationFeePaise })
              .from(marketplaceBookings)
              .where(eq(marketplaceBookings.id, attempt.bookingId));
            const feeStatus =
              booking && attempt.amountPaise < booking.reservationFeePaise
                ? "PARTIAL_REFUND"
                : "REFUNDED";
            await db
              .update(marketplaceBookings)
              .set({ reservationFeeStatus: feeStatus, updatedAt: now })
              .where(eq(marketplaceBookings.id, attempt.bookingId));
          }
        }
      }
      await finalizeEvent("PROCESSED");
      return NextResponse.json({ received: true, outcome: "REFUND_UPDATED" });
    }

    await finalizeEvent("IGNORED", "UNHANDLED_EVENT_TYPE");
    return NextResponse.json({ received: true, ignored: true });
  } catch (err) {
    return jsonError(err);
  }
}
