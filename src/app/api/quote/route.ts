import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { pricingRules, turfs } from "@/db/schema";
import { quoteRequestSchema } from "@/lib/validation";
import { validateSlotBounds } from "@/lib/time";
import { computeBookingQuote } from "@/lib/pricing";
import { AppError, assertLegacyRoutesEnabled, jsonError } from "@/lib/http";

export async function POST(req: Request) {
  try {
    assertLegacyRoutesEnabled();
    const body = quoteRequestSchema.parse(await req.json());
    const db = await getDb();

    const startAt = new Date(body.startAt);
    const endAt = new Date(body.endAt);
    const bounds = validateSlotBounds(body.businessDate, startAt, endAt, new Date(), {
      allowPast: true,
    });
    if (!bounds.ok) {
      throw new AppError(bounds.error, 400, "INVALID_SLOT");
    }

    const [turf] = await db
      .select()
      .from(turfs)
      .where(and(eq(turfs.id, body.turfId), eq(turfs.isActive, true)));
    if (!turf) {
      throw new AppError("Turf not found.", 404, "TURF_NOT_FOUND");
    }

    const rules = await db
      .select()
      .from(pricingRules)
      .where(and(eq(pricingRules.turfId, turf.id), eq(pricingRules.isActive, true)));

    const quote = computeBookingQuote({
      businessDate: body.businessDate,
      startOffset: bounds.startOffset,
      endOffset: bounds.endOffset,
      scope: body.scope,
      fullTurfMultiplier: Number(turf.fullTurfMultiplier),
      rules,
    });

    return NextResponse.json(quote);
  } catch (err) {
    return jsonError(err);
  }
}
