import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { bookings, payments, turfs } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { expireOverdueHolds, getGroundCodesByBookingIds } from "@/lib/bookings";
import { AppError, jsonError } from "@/lib/http";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) throw new AppError("Please sign in.", 401, "UNAUTHORIZED");

    const { id } = await context.params;
    const db = await getDb();
    await expireOverdueHolds(db);

    const [row] = await db
      .select({
        booking: bookings,
        turfCode: turfs.code,
        turfName: turfs.name,
      })
      .from(bookings)
      .innerJoin(turfs, eq(bookings.turfId, turfs.id))
      .where(eq(bookings.id, id));

    if (!row || row.booking.userId !== user.id) {
      throw new AppError("Booking not found.", 404, "NOT_FOUND");
    }

    const [paymentRows, groundMap] = await Promise.all([
      db.select().from(payments).where(eq(payments.bookingId, id)),
      getGroundCodesByBookingIds(db, [id]),
    ]);

    return NextResponse.json({
      booking: {
        ...row.booking,
        turfCode: row.turfCode,
        turfName: row.turfName,
        groundCodes: groundMap.get(id) ?? [],
      },
      payments: paymentRows,
    });
  } catch (err) {
    return jsonError(err);
  }
}
