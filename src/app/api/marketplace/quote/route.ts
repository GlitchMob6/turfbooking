import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { venueSchedules, venues } from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/utils";
import { expandPackageToResourceIds } from "@/lib/marketplace/allocation";
import { computeMarketplaceQuote } from "@/lib/marketplace/pricing";
import {
  getDayOfWeekForDate,
  utcToVenueScheduleOffset,
} from "@/lib/marketplace/timezone";

const quoteSchema = z.object({
  venueId: z.string().uuid(),
  packageId: z.string().uuid(),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startAt: z.string().datetime(),
  endAt: z.string().datetime(),
});

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const rl = await checkRateLimit(`quote:${ip}`, 120, 60);
    if (!rl.allowed) {
      throw new AppError(
        "Too many quote requests. Please wait a moment.",
        429,
        "RATE_LIMITED"
      );
    }

    const body = quoteSchema.parse(await req.json());
    const db = await getDb();
    const [venue] = await db
      .select()
      .from(venues)
      .where(eq(venues.id, body.venueId));
    if (!venue || venue.status !== "ACTIVE") {
      throw new AppError("Venue not found.", 404, "NOT_FOUND");
    }

    const dow = getDayOfWeekForDate(body.businessDate);
    const schedRows = await db
      .select()
      .from(venueSchedules)
      .where(eq(venueSchedules.venueId, venue.id));
    const sched =
      schedRows.find((s) => s.dayOfWeek === dow) ??
      schedRows.find((s) => s.dayOfWeek === null) ?? {
        openMinuteOfDay: 330,
        totalOperatingMinutes: 1200,
        isClosed: false,
      };
    if (sched.isClosed) {
      throw new AppError("Venue is closed on this date.", 400, "VALIDATION_ERROR");
    }

    const startOffset = utcToVenueScheduleOffset(
      body.businessDate,
      sched.openMinuteOfDay,
      new Date(body.startAt),
      venue.timezone
    );
    const endOffset = utcToVenueScheduleOffset(
      body.businessDate,
      sched.openMinuteOfDay,
      new Date(body.endAt),
      venue.timezone
    );
    if (startOffset < 0 || endOffset > sched.totalOperatingMinutes || endOffset <= startOffset) {
      throw new AppError(
        "Selected time is outside venue operating hours.",
        400,
        "VALIDATION_ERROR"
      );
    }

    const resourceIds = await expandPackageToResourceIds(
      db,
      venue.id,
      body.packageId
    );
    const quote = await computeMarketplaceQuote(db, {
      venueId: venue.id,
      packageId: body.packageId,
      businessDate: body.businessDate,
      startOffsetMinutes: startOffset,
      endOffsetMinutes: endOffset,
      slotStepMinutes: venue.slotStepMinutes,
      resourceCount: resourceIds.length,
    });

    return NextResponse.json(quote);
  } catch (err) {
    return jsonError(err);
  }
}
