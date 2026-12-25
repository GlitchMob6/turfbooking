import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { bookings } from "@/db/schema";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { expireOverdueHolds } from "@/lib/bookings";
import { formatIstDate } from "@/lib/time";
import { AppError, jsonError } from "@/lib/http";

export async function GET(req: Request) {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) throw new AppError("Unauthorized", 401, "UNAUTHORIZED");

    const { searchParams } = new URL(req.url);
    const date = searchParams.get("date") || formatIstDate(new Date());

    const db = await getDb();
    await expireOverdueHolds(db);

    const rows = await db
      .select()
      .from(bookings)
      .where(eq(bookings.businessDate, date));

    let revenuePaidPaise = 0;
    let pendingCollectPaise = 0;
    let onlineCount = 0;
    let offlineCount = 0;
    let blockCount = 0;
    let activeHolds = 0;
    let groundSlotsBooked = 0;

    for (const r of rows) {
      if (r.status === "HOLD") {
        activeHolds += 1;
        continue;
      }
      if (r.status === "CANCELLED" || r.status === "EXPIRED" || r.status === "NO_SHOW") {
        continue;
      }

      const groundMultiplier = r.scope === "FULL_TURF" ? 2 : 1;
      groundSlotsBooked += (r.durationMinutes / 30) * groundMultiplier;

      if (r.source === "BLOCK") {
        blockCount += 1;
        continue;
      }
      if (r.source === "ONLINE") onlineCount += 1;
      if (r.source === "OFFLINE") offlineCount += 1;

      if (r.paymentStatus === "PAID") {
        revenuePaidPaise += r.totalPaise;
      } else if (r.paymentStatus === "UNPAID" || r.paymentStatus === "PENDING") {
        pendingCollectPaise += r.totalPaise;
      }
    }

    // 6 grounds * 40 half-hour slots = 240 total ground-slots per day
    const occupancyPercent = Math.min(
      100,
      Math.round((groundSlotsBooked / 240) * 100)
    );

    return NextResponse.json({
      date,
      revenuePaidPaise,
      pendingCollectPaise,
      onlineCount,
      offlineCount,
      blockCount,
      activeHolds,
      occupancyPercent,
      totalBookings: onlineCount + offlineCount,
    });
  } catch (err) {
    return jsonError(err);
  }
}
