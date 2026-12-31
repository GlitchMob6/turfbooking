import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { getAvailabilityForDate } from "@/lib/bookings";
import { formatIstDate, getBookableDates } from "@/lib/time";
import { getSystemSettings } from "@/lib/settings";
import { businessDateSchema } from "@/lib/validation";
import { checkRateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/utils";
import { AppError, assertLegacyRoutesEnabled, jsonError } from "@/lib/http";

export async function GET(req: Request) {
  try {
    assertLegacyRoutesEnabled();
    const ip = getClientIp(req);
    const rl = await checkRateLimit(`avail:${ip}`, 180, 60);
    if (!rl.allowed) {
      throw new AppError("Too many requests. Please slow down.", 429, "RATE_LIMITED");
    }

    const db = await getDb();
    const { searchParams } = new URL(req.url);
    const rawDate = searchParams.get("date");
    const now = new Date();
    const businessDate = rawDate
      ? businessDateSchema.parse(rawDate)
      : formatIstDate(now);

    const settings = await getSystemSettings(db);
    const bookableDates = getBookableDates(now, settings.booking_days_ahead);
    const allowed = bookableDates.some((d) => d.date === businessDate);
    if (!allowed) {
      throw new AppError(
        `Bookings are available only for the next ${settings.booking_days_ahead + 1} days.`,
        400,
        "OUTSIDE_BOOKING_WINDOW"
      );
    }

    const payload = await getAvailabilityForDate(db, businessDate, { now });
    return NextResponse.json(payload);
  } catch (err) {
    return jsonError(err);
  }
}
