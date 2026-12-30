import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { marketplaceBookings, venues } from "@/db/schema";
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
    const items = await db
      .select({
        booking: marketplaceBookings,
        venueName: venues.name,
        venueSlug: venues.slug,
      })
      .from(marketplaceBookings)
      .leftJoin(venues, eq(marketplaceBookings.venueId, venues.id))
      .where(eq(marketplaceBookings.customerId, auth.id))
      .orderBy(desc(marketplaceBookings.createdAt))
      .limit(50);

    return NextResponse.json({
      items: items.map(({ booking: b, venueName, venueSlug }) => ({
        ...b,
        venueName: venueName ?? "",
        venueSlug: venueSlug ?? "",
        qrPayload:
          b.status === "APPROVED" ||
          b.status === "ATTENDANCE_CONFIRMED" ||
          b.status === "CHECKED_IN"
            ? signBookingQrPayload(b.bookingCode)
            : null,
      })),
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
