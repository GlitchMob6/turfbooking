import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { completeBookingAndRecordCollection } from "@/lib/marketplace/booking-lifecycle";

const completeSchema = z.object({
  actualCollectedPaise: z.number().int().min(0).max(100_000_000),
  collectionMethod: z.enum(["CASH", "UPI", "CARD", "OTHER"]),
  varianceReason: z.string().trim().max(400).optional(),
});

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    const body = completeSchema.parse(await req.json());
    const result = await completeBookingAndRecordCollection(db, actor, {
      bookingId: id,
      actualCollectedPaise: body.actualCollectedPaise,
      collectionMethod: body.collectionMethod,
      varianceReason: body.varianceReason,
    });
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
