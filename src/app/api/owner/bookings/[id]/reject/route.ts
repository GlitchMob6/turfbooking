import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { rejectBookingRequest } from "@/lib/marketplace/booking-lifecycle";

const rejectSchema = z.object({
  reason: z.string().trim().min(3).max(300),
});

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    const body = rejectSchema.parse(await req.json());
    const result = await rejectBookingRequest(db, actor, {
      bookingId: id,
      reason: body.reason,
    });
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
