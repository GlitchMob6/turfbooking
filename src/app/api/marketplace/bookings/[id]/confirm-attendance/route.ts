import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { jsonError } from "@/lib/http";
import { requireCustomerAuth } from "@/lib/marketplace/auth-guard";
import { confirmAttendance } from "@/lib/marketplace/booking-lifecycle";

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const auth = await requireCustomerAuth(req, db);
    const booking = await confirmAttendance(db, {
      customerId: auth.id,
      bookingId: id,
    });
    return NextResponse.json({ booking });
  } catch (err) {
    return jsonError(err);
  }
}
