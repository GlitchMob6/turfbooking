import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { createOfflineOrBlockBooking } from "@/lib/bookings";
import { offlineBookingSchema } from "@/lib/validation";
import { getClientIp } from "@/lib/utils";
import { AppError, assertSameOrigin, jsonError } from "@/lib/http";

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const admin = await getCurrentAdmin();
    if (!admin) throw new AppError("Unauthorized", 401, "UNAUTHORIZED");

    const body = offlineBookingSchema.parse(await req.json());
    const db = await getDb();

    const booking = await createOfflineOrBlockBooking(db, {
      adminId: admin.id,
      adminLabel: `${admin.name} (${admin.role})`,
      source: body.source,
      turfId: body.turfId,
      scope: body.scope,
      groundId: body.groundId,
      businessDate: body.businessDate,
      startAt: new Date(body.startAt),
      endAt: new Date(body.endAt),
      customerName: body.customerName,
      customerPhone: body.customerPhone,
      paymentMethod: body.paymentMethod,
      paymentStatus: body.paymentStatus,
      customTotalPaise: body.customTotalPaise,
      notes: body.notes,
      ip: getClientIp(req),
    });

    return NextResponse.json({ booking }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
