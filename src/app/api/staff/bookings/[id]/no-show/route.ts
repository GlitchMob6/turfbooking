import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { markBookingNoShow } from "@/lib/marketplace/booking-lifecycle";

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    const result = await markBookingNoShow(db, actor, { bookingId: id });
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
