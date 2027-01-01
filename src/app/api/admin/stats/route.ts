import { NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { bookings } from "@/db/schema";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { expireOverdueHolds } from "@/lib/bookings";
import { getAuthorizedLegacyTurfIds } from "@/lib/marketplace/permissions";
import { formatIstDate } from "@/lib/time";
import { AppError, jsonError } from "@/lib/http";

export async function GET(req: Request) {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) throw new AppError("Unauthorized", 401, "UNAUTHORIZED");

    const { searchParams } = new URL(req.url);
    const date = searchParams.get("date") || formatIstDate(new Date());

    const db = await getDb();
    const actor = { id: admin.id, role: admin.role };
    const authorizedTurfIds = await getAuthorizedLegacyTurfIds(
      db,
      actor,
      "bookings.view"
    );

    if (authorizedTurfIds !== null && authorizedTurfIds.length === 0) {
      return NextResponse.json({
        date,
        revenuePaidPaise: 0,
        pendingCollectPaise: 0,
        onlineCount: 0,
        offlineCount: 0,
        blockCount: 0,
        activeHolds: 0,
        occupancyPercent: 0,
        totalBookings: 0,
      });
    }

    const financeTurfIds = await getAuthorizedLegacyTurfIds(
      db,
      actor,
      "finance.view"
    );
    const canViewFinance =
      financeTurfIds === null || financeTurfIds.length > 0;
    const financeSet = financeTurfIds ? new Set(financeTurfIds) : null;

    await expireOverdueHolds(db);

    const rows = await db
      .select()
      .from(bookings)
      .where(
        authorizedTurfIds === null
          ? eq(bookings.businessDate, date)
          : and(
              eq(bookings.businessDate, date),
              inArray(bookings.turfId, authorizedTurfIds)
            )
      );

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

      if (canViewFinance && (!financeSet || financeSet.has(r.turfId))) {
        if (r.paymentStatus === "PAID") {
          revenuePaidPaise += r.totalPaise;
        } else if (r.paymentStatus === "UNPAID" || r.paymentStatus === "PENDING") {
          pendingCollectPaise += r.totalPaise;
        }
      }
    }

    // 6 grounds * 40 half-hour slots = 240 total ground-slots per day
    const occupancyPercent = Math.min(
      100,
      Math.round((groundSlotsBooked / 240) * 100)
    );

    return NextResponse.json({
      date,
      revenuePaidPaise: canViewFinance ? revenuePaidPaise : 0,
      pendingCollectPaise: canViewFinance ? pendingCollectPaise : 0,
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
