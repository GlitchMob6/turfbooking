import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { bookings, groundAllocations, payments } from "@/db/schema";
import { verifyRazorpayWebhookSignature } from "@/lib/razorpay";
import { invalidateAvailability } from "@/lib/cache";
import { writeAuditLog } from "@/lib/audit";
import { isLegacyRoutesEnabled } from "@/lib/env";

export async function POST(req: Request) {
  if (!isLegacyRoutesEnabled()) {
    return NextResponse.json(
      { error: "Legacy Razorpay webhook is disabled in production.", code: "LEGACY_ROUTE_DISABLED" },
      { status: 410 }
    );
  }
  const rawBody = await req.text();
  const signature = req.headers.get("x-razorpay-signature");

  if (!verifyRazorpayWebhookSignature(rawBody, signature)) {
    return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
  }

  let event: {
    event: string;
    payload?: {
      payment?: {
        entity?: { id: string; order_id: string; amount: number; status: string };
      };
      refund?: {
        entity?: { id: string; payment_id: string; amount: number; status: string };
      };
    };
  };

  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const eventId = req.headers.get("x-razorpay-event-id") || `${event.event}:${Date.now()}`;
  const db = await getDb();

  // Deduplicate webhook delivery
  const [alreadyProcessed] = await db
    .select({ id: payments.id })
    .from(payments)
    .where(eq(payments.rawWebhookEventId, eventId));
  if (alreadyProcessed) {
    return NextResponse.json({ ok: true, deduplicated: true });
  }

  const now = new Date();

  if (event.event === "payment.captured") {
    const entity = event.payload?.payment?.entity;
    if (!entity?.order_id) {
      return NextResponse.json({ ok: true, ignored: true });
    }

    const [payment] = await db
      .select()
      .from(payments)
      .where(eq(payments.razorpayOrderId, entity.order_id));
    if (!payment) {
      return NextResponse.json({ ok: true, ignored: true });
    }

    const [booking] = await db
      .select()
      .from(bookings)
      .where(eq(bookings.id, payment.bookingId));
    if (!booking) {
      return NextResponse.json({ ok: true, ignored: true });
    }

    await db.transaction(async (tx) => {
      await tx
        .update(payments)
        .set({
          razorpayPaymentId: entity.id,
          status: "CAPTURED",
          rawWebhookEventId: eventId,
          paidAt: now,
        })
        .where(eq(payments.id, payment.id));

      await tx
        .update(bookings)
        .set({
          status: "CONFIRMED",
          paymentStatus: "PAID",
          holdExpiresAt: null,
          updatedAt: now,
        })
        .where(eq(bookings.id, booking.id));

      await tx
        .update(groundAllocations)
        .set({ isActive: true })
        .where(eq(groundAllocations.bookingId, booking.id));

      await writeAuditLog(tx as unknown as typeof db, {
        actorType: "SYSTEM",
        actorLabel: "Razorpay Webhook",
        action: "PAYMENT_CAPTURED_WEBHOOK",
        entityType: "booking",
        entityId: booking.id,
        afterJson: { eventId, paymentId: entity.id, amountPaise: entity.amount },
      });
    });

    await invalidateAvailability(booking.businessDate);
  } else if (event.event === "payment.failed") {
    const entity = event.payload?.payment?.entity;
    if (entity?.order_id) {
      const [payment] = await db
        .select()
        .from(payments)
        .where(eq(payments.razorpayOrderId, entity.order_id));
      if (payment && payment.status !== "CAPTURED") {
        await db
          .update(payments)
          .set({ status: "FAILED", rawWebhookEventId: eventId })
          .where(eq(payments.id, payment.id));
      }
    }
  }

  return NextResponse.json({ ok: true });
}
