import { NextResponse } from "next/server";
import { and, asc, eq, gt, lt } from "drizzle-orm";
import { getDb } from "@/db";
import { bookings, groundAllocations, grounds, turfs } from "@/db/schema";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { expireOverdueHolds } from "@/lib/bookings";
import {
  buildBusinessDaySlots,
  businessOffsetToDate,
  formatIstDate,
} from "@/lib/time";
import { businessDateSchema } from "@/lib/validation";
import { APP_CONFIG } from "@/lib/config";
import { AppError, jsonError } from "@/lib/http";

export async function GET(req: Request) {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) throw new AppError("Unauthorized", 401, "UNAUTHORIZED");

    const { searchParams } = new URL(req.url);
    const rawDate = searchParams.get("date");
    const businessDate = rawDate
      ? businessDateSchema.parse(rawDate)
      : formatIstDate(new Date());

    const db = await getDb();
    await expireOverdueHolds(db);

    const dayStart = businessOffsetToDate(businessDate, 0);
    const dayEnd = businessOffsetToDate(businessDate, APP_CONFIG.totalOperatingMinutes);
    const slots = buildBusinessDaySlots(businessDate);

    const [turfRows, groundRows, allocRows] = await Promise.all([
      db.select().from(turfs).orderBy(asc(turfs.sortOrder)),
      db.select().from(grounds).orderBy(asc(grounds.sortOrder)),
      db
        .select({
          groundId: groundAllocations.groundId,
          bookingId: bookings.id,
          bookingCode: bookings.bookingCode,
          source: bookings.source,
          scope: bookings.scope,
          turfId: bookings.turfId,
          customerName: bookings.customerName,
          customerPhone: bookings.customerPhone,
          startAt: bookings.startAt,
          endAt: bookings.endAt,
          durationMinutes: bookings.durationMinutes,
          status: bookings.status,
          paymentMethod: bookings.paymentMethod,
          paymentStatus: bookings.paymentStatus,
          totalPaise: bookings.totalPaise,
          notes: bookings.notes,
          holdExpiresAt: bookings.holdExpiresAt,
        })
        .from(groundAllocations)
        .innerJoin(bookings, eq(groundAllocations.bookingId, bookings.id))
        .where(
          and(
            eq(groundAllocations.isActive, true),
            lt(groundAllocations.startAt, dayEnd),
            gt(groundAllocations.endAt, dayStart)
          )
        ),
    ]);

    return NextResponse.json({
      businessDate,
      slots,
      turfs: turfRows.map((t) => ({
        id: t.id,
        code: t.code,
        name: t.name,
        fullTurfMultiplier: Number(t.fullTurfMultiplier),
        grounds: groundRows
          .filter((g) => g.turfId === t.id)
          .map((g) => ({ id: g.id, code: g.code, name: g.name })),
      })),
      allocations: allocRows,
    });
  } catch (err) {
    return jsonError(err);
  }
}
