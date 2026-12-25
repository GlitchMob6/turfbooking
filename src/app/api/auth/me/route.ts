import { NextResponse } from "next/server";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { bookings } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { getSystemSettings } from "@/lib/settings";
import { jsonError } from "@/lib/http";

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ user: null });
    }

    const db = await getDb();
    const settings = await getSystemSettings(db);
    const now = new Date();

    const unpaidRows = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(bookings)
      .where(
        and(
          eq(bookings.userId, user.id),
          inArray(bookings.status, ["HOLD", "CONFIRMED"]),
          eq(bookings.paymentStatus, "UNPAID"),
          gt(bookings.endAt, now)
        )
      );

    return NextResponse.json({
      user: {
        id: user.id,
        phoneE164: user.phoneE164,
        username: user.username,
        needsUsername: !user.username,
        activeUnpaidCount: Number(unpaidRows[0]?.count ?? 0),
        maxUnpaidAllowed: settings.max_unpaid_bookings_per_user,
      },
    });
  } catch (err) {
    return jsonError(err);
  }
}
