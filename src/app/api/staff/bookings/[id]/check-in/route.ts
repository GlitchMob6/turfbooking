import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { checkInBooking } from "@/lib/marketplace/booking-lifecycle";

const checkInBodySchema = z
  .object({
    qrPayload: z.string().trim().min(4).max(128).optional(),
    manualOverride: z.boolean().optional(),
    bookingCode: z.string().trim().min(4).max(32).optional(),
    reason: z.string().trim().max(240).optional(),
  })
  .optional();

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const rawText = await req.text();
    const parsedBody = rawText.trim()
      ? checkInBodySchema.parse(JSON.parse(rawText))
      : undefined;

    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    const booking = await checkInBooking(db, actor, {
      bookingId: id,
      qrPayload: parsedBody?.qrPayload,
      manualOverride: parsedBody?.manualOverride,
      bookingCode: parsedBody?.bookingCode,
      reason: parsedBody?.reason,
    });
    return NextResponse.json({ booking });
  } catch (err) {
    return jsonError(err);
  }
}
