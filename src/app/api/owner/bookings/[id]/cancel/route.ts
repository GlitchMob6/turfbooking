import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { cancelBookingByVenue } from "@/lib/marketplace/booking-lifecycle";

const cancelSchema = z.object({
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
    const body = cancelSchema.parse(await req.json());

    // Cancellation, allocation release, ledger debit, refund_attempts queueing,
    // and audit_logs write all commit atomically inside cancelBookingByVenue().
    const result = await cancelBookingByVenue(db, actor, {
      bookingId: id,
      reason: body.reason,
      actorLabel: `${actor.name} (${actor.role})`,
    });

    return NextResponse.json({
      booking: result.booking,
      refundPaise: result.refundPaise,
      refundId: result.refundId,
    });
  } catch (err) {
    return jsonError(err);
  }
}
