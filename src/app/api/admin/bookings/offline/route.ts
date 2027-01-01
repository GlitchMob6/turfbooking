import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { createOfflineOrBlockBooking } from "@/lib/bookings";
import { assertLegacyTurfPermission } from "@/lib/marketplace/permissions";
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
    const actor = { id: admin.id, role: admin.role };

    // Preserve legitimate offline bookings & slot blocks while enforcing venue-level authorization
    await assertLegacyTurfPermission(db, actor, body.turfId, "offline.create");

    // Arbitrary price overrides require explicit pricing.manage authorization + reason
    if (body.source === "OFFLINE" && body.customTotalPaise !== undefined) {
      await assertLegacyTurfPermission(db, actor, body.turfId, "pricing.manage");
      if (!body.notes || body.notes.trim().length < 3) {
        throw new AppError(
          "A reason in notes (min 3 characters) is required when overriding offline booking price.",
          422,
          "OVERRIDE_REASON_REQUIRED"
        );
      }
    }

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
      customTotalPaise:
        body.source === "OFFLINE" ? body.customTotalPaise : undefined,
      notes: body.notes,
      ip: getClientIp(req),
    });

    return NextResponse.json({ booking }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
