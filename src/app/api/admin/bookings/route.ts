import { NextResponse } from "next/server";
import { and, desc, eq, ilike, or } from "drizzle-orm";
import { getDb } from "@/db";
import { bookings, turfs } from "@/db/schema";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { expireOverdueHolds, getGroundCodesByBookingIds } from "@/lib/bookings";
import { AppError, jsonError } from "@/lib/http";

export async function GET(req: Request) {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) throw new AppError("Unauthorized", 401, "UNAUTHORIZED");

    const { searchParams } = new URL(req.url);
    const date = searchParams.get("date");
    const status = searchParams.get("status");
    const source = searchParams.get("source");
    const q = searchParams.get("q")?.trim();

    const db = await getDb();
    await expireOverdueHolds(db);

    const conditions = [];
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      conditions.push(eq(bookings.businessDate, date));
    }
    if (status && status !== "ALL") {
      conditions.push(eq(bookings.status, status as typeof bookings.$inferSelect.status));
    }
    if (source && source !== "ALL") {
      conditions.push(eq(bookings.source, source as typeof bookings.$inferSelect.source));
    }
    if (q) {
      const pattern = `%${q}%`;
      conditions.push(
        or(
          ilike(bookings.bookingCode, pattern),
          ilike(bookings.customerName, pattern),
          ilike(bookings.customerPhone, pattern)
        )
      );
    }

    const rows = await db
      .select({
        id: bookings.id,
        bookingCode: bookings.bookingCode,
        source: bookings.source,
        scope: bookings.scope,
        turfCode: turfs.code,
        turfName: turfs.name,
        customerName: bookings.customerName,
        customerPhone: bookings.customerPhone,
        businessDate: bookings.businessDate,
        startAt: bookings.startAt,
        endAt: bookings.endAt,
        durationMinutes: bookings.durationMinutes,
        status: bookings.status,
        paymentMethod: bookings.paymentMethod,
        paymentStatus: bookings.paymentStatus,
        totalPaise: bookings.totalPaise,
        notes: bookings.notes,
        createdAt: bookings.createdAt,
      })
      .from(bookings)
      .innerJoin(turfs, eq(bookings.turfId, turfs.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(bookings.createdAt))
      .limit(200);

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
