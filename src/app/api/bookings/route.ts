import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { bookings, turfs } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import {
  createOnlineBooking,
  expireOverdueHolds,
  getGroundCodesByBookingIds,
} from "@/lib/bookings";
import { createBookingSchema } from "@/lib/validation";
import { checkRateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/utils";
import { AppError, assertLegacyRoutesEnabled, assertSameOrigin, jsonError } from "@/lib/http";
import { env } from "@/lib/env";

export async function GET() {
  try {
    assertLegacyRoutesEnabled();
    const user = await getCurrentUser();
    if (!user) throw new AppError("Please sign in to view bookings.", 401, "UNAUTHORIZED");

    const db = await getDb();
    await expireOverdueHolds(db);

    const rows = await db
      .select({
        id: bookings.id,
        bookingCode: bookings.bookingCode,
        source: bookings.source,
        scope: bookings.scope,
        turfId: bookings.turfId,
        turfCode: turfs.code,
        turfName: turfs.name,
        businessDate: bookings.businessDate,
        startAt: bookings.startAt,
        endAt: bookings.endAt,
        durationMinutes: bookings.durationMinutes,
        status: bookings.status,
        paymentMethod: bookings.paymentMethod,
        paymentStatus: bookings.paymentStatus,
        subtotalPaise: bookings.subtotalPaise,
        discountPaise: bookings.discountPaise,
        totalPaise: bookings.totalPaise,
        priceBreakdown: bookings.priceBreakdown,
        holdExpiresAt: bookings.holdExpiresAt,
        cancelledAt: bookings.cancelledAt,
        cancelledReason: bookings.cancelledReason,
        createdAt: bookings.createdAt,
      })
      .from(bookings)
      .innerJoin(turfs, eq(bookings.turfId, turfs.id))
      .where(eq(bookings.userId, user.id))
      .orderBy(desc(bookings.startAt));

    const groundMap = await getGroundCodesByBookingIds(
      db,
      rows.map((r) => r.id)
    );

    return NextResponse.json({
      bookings: rows.map((r) => ({
        ...r,
        groundCodes: groundMap.get(r.id) ?? [],
      })),
    });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: Request) {
  try {
    assertLegacyRoutesEnabled();
    assertSameOrigin(req);
    const user = await getCurrentUser();
    if (!user) throw new AppError("Please sign in with your mobile number first.", 401, "UNAUTHORIZED");
    if (!user.username) {
      throw new AppError("Please set your display name before booking.", 400, "USERNAME_REQUIRED");
    }
    if (!user.phoneE164) {
      throw new AppError(
        "Please verify your mobile number before booking (required for payment and venue contact).",
        400,
        "PHONE_REQUIRED"
      );
    }

    const ip = getClientIp(req);
    const rl = await checkRateLimit(`book:${user.id}:${ip}`, 15, 60);
    if (!rl.allowed) {
      throw new AppError("Too many booking attempts. Please wait a moment.", 429, "RATE_LIMITED");
    }

    const body = createBookingSchema.parse(await req.json());
    const db = await getDb();

    const headerIdem = req.headers.get("idempotency-key") || undefined;
    const result = await createOnlineBooking(db, {
      userId: user.id,
      userPhone: user.phoneE164,
      userName: user.username,
      turfId: body.turfId,
      scope: body.scope,
      groundId: body.groundId,
      businessDate: body.businessDate,
      startAt: new Date(body.startAt),
      endAt: new Date(body.endAt),
      paymentMethod: body.paymentMethod,
      idempotencyKey: body.idempotencyKey || headerIdem,
      notes: body.notes,
      ip,
    });

    return NextResponse.json(
      {
        booking: result.booking,
        payment: result.payment,
        razorpayOrder: result.razorpayOrder ?? null,
        razorpayKeyId: env.isRazorpayMock ? null : env.RAZORPAY_KEY_ID,
        deduplicated: result.deduplicated,
      },
      { status: result.deduplicated ? 200 : 201 }
    );
  } catch (err) {
    return jsonError(err);
  }
}
