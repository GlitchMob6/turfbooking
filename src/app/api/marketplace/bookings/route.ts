import { NextResponse } from "next/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import {
  disputes,
  marketplaceBookings,
  packages,
  receipts,
  reviews,
  venues,
} from "@/db/schema";
import { createCashfreeOrder } from "@/lib/cashfree";
import { jsonError } from "@/lib/http";
import { requireCustomerAuth } from "@/lib/marketplace/auth-guard";
import { submitBookingRequest } from "@/lib/marketplace/booking-lifecycle";
import { signBookingQrPayload } from "@/lib/marketplace/qr";

const createSchema = z.object({
  venueId: z.string().uuid(),
  packageId: z.string().uuid(),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startAt: z.string().datetime(),
  endAt: z.string().datetime(),
  payReservationFee: z.boolean().optional(),
  notes: z.string().trim().max(240).optional(),
});

export async function GET(req: Request) {
  try {
    const db = await getDb();
    const auth = await requireCustomerAuth(req, db);
    const url = new URL(req.url);
    const page = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
    const rawLimit = Number.parseInt(url.searchParams.get("limit") ?? "50", 10) || 50;
    const limit = Math.min(100, Math.max(1, rawLimit));
    const offset = (page - 1) * limit;

    const items = await db
      .select({
        booking: marketplaceBookings,
        venueName: venues.name,
        venueSlug: venues.slug,
        venueTimezone: venues.timezone,
        venueLocality: venues.locality,
        venueCity: venues.city,
        lateArrivalGraceMinutes: venues.lateArrivalGraceMinutes,
        cancelPolicyJson: venues.cancelPolicyJson,
        packageName: packages.name,
      })
      .from(marketplaceBookings)
      .leftJoin(venues, eq(marketplaceBookings.venueId, venues.id))
      .leftJoin(packages, eq(marketplaceBookings.packageId, packages.id))
      .where(eq(marketplaceBookings.customerId, auth.id))
      .orderBy(desc(marketplaceBookings.createdAt))
      .limit(limit)
      .offset(offset);

    const bookingIds = items.map((r) => r.booking.id);
    const [receiptRows, reviewRows, openDisputeRows] =
      bookingIds.length > 0
        ? await Promise.all([
            db
              .select({
                bookingId: receipts.bookingId,
                customerAckStatus: receipts.customerAckStatus,
              })
              .from(receipts)
              .where(inArray(receipts.bookingId, bookingIds)),
            db
              .select({ bookingId: reviews.bookingId })
              .from(reviews)
              .where(inArray(reviews.bookingId, bookingIds)),
            db
              .select({
                id: disputes.id,
                bookingId: disputes.bookingId,
                status: disputes.status,
              })
              .from(disputes)
              .where(
                and(
                  inArray(disputes.bookingId, bookingIds),
                  inArray(disputes.status, ["OPEN", "UNDER_REVIEW"])
                )
              ),
          ])
        : [[], [], []];

    const receiptByBooking = new Map(
      receiptRows.map((r) => [r.bookingId, r.customerAckStatus])
    );
    const reviewedSet = new Set(reviewRows.map((r) => r.bookingId));
    const openDisputeByBooking = new Map(
      openDisputeRows.map((d) => [d.bookingId, d.id])
    );

    return NextResponse.json({
      page,
      limit,
      items: items.map(
        ({
          booking: b,
          venueName,
          venueSlug,
          venueTimezone,
          venueLocality,
          venueCity,
          lateArrivalGraceMinutes,
          cancelPolicyJson,
          packageName,
        }) => ({
          ...b,
          venueName: venueName ?? "",
          venueSlug: venueSlug ?? "",
          venueTimezone: venueTimezone ?? b.venueTimezone ?? "Asia/Kolkata",
          venueLocality: venueLocality ?? "",
          venueCity: venueCity ?? "",
          packageName: packageName ?? "",
          lateArrivalGraceMinutes: lateArrivalGraceMinutes ?? 15,
          cancelPolicy: cancelPolicyJson ?? [],
          hasReceipt: receiptByBooking.has(b.id),
          receiptAckStatus: receiptByBooking.get(b.id) ?? null,
          hasReview: reviewedSet.has(b.id),
          openDisputeId: openDisputeByBooking.get(b.id) ?? null,
          qrPayload:
            b.status === "APPROVED" ||
            b.status === "ATTENDANCE_CONFIRMED" ||
            b.status === "CHECKED_IN"
              ? signBookingQrPayload(b.bookingCode)
              : null,
        })
      ),
    });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: Request) {
  try {
    const db = await getDb();
    const auth = await requireCustomerAuth(req, db);
    const body = createSchema.parse(await req.json());
    const idempotencyKey = req.headers.get("idempotency-key")?.trim() || undefined;

    const { booking, deduplicated } = await submitBookingRequest(db, {
      customerId: auth.id,
      venueId: body.venueId,
      packageId: body.packageId,
      businessDate: body.businessDate,
      startAt: new Date(body.startAt),
      endAt: new Date(body.endAt),
      payReservationFee: body.payReservationFee,
      idempotencyKey,
      notes: body.notes,
    });

    if (booking.status === "PENDING_PAYMENT" && booking.reservationFeePaise > 0) {
      const payment = await createCashfreeOrder({
        orderId: `${booking.bookingCode}-FEE`,
        amountPaise: booking.reservationFeePaise,
        customerId: auth.id,
        customerPhone: auth.phoneE164 ?? booking.customerPhone,
        customerName: auth.username ?? undefined,
        orderExpiryTime: booking.checkoutExpiresAt,
      });
      return NextResponse.json(
        { booking, deduplicated, payment },
        { status: deduplicated ? 200 : 201 }
      );
    }

    return NextResponse.json(
      { booking, deduplicated, payment: null },
      { status: deduplicated ? 200 : 201 }
    );
  } catch (err) {
    return jsonError(err);
  }
}
