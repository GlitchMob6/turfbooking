import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { jsonError } from "@/lib/http";
import { requireCustomerAuth } from "@/lib/marketplace/auth-guard";
import { cancelBookingByCustomer } from "@/lib/marketplace/booking-lifecycle";

const cancelSchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const auth = await requireCustomerAuth(req, db);
    const body = cancelSchema.parse(await req.json().catch(() => ({})));
    const result = await cancelBookingByCustomer(db, {
      customerId: auth.id,
      bookingId: id,
      reason: body.reason,
    });
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
