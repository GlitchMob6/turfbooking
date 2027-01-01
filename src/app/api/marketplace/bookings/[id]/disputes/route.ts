import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { jsonError } from "@/lib/http";
import { requireCustomerAuth } from "@/lib/marketplace/auth-guard";
import {
  listBookingDisputesForCustomer,
  openDispute,
} from "@/lib/marketplace/receipts-disputes";

const disputeSchema = z.object({
  category: z.enum(["AMOUNT_MISMATCH", "RECEIPT_ERROR", "REFUND_ISSUE", "OTHER"]),
  description: z.string().trim().min(10).max(1000),
});

export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const auth = await requireCustomerAuth(req, db);
    const items = await listBookingDisputesForCustomer(db, {
      customerId: auth.id,
      bookingId: id,
    });
    return NextResponse.json({ items });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const auth = await requireCustomerAuth(req, db);
    const body = disputeSchema.parse(await req.json());
    const result = await openDispute(db, {
      customerId: auth.id,
      bookingId: id,
      category: body.category,
      description: body.description,
    });
    const d = result.dispute;
    // Project strictly customer-safe fields matching GET (no ownerId/venueId/customerId/resolvedBySuperAdminId).
    return NextResponse.json(
      {
        dispute: {
          id: d.id,
          bookingId: d.bookingId,
          category: d.category,
          description: d.description,
          status: d.status,
          resolutionNote: d.resolutionNote,
          resolvedAt: d.resolvedAt,
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return jsonError(err);
  }
}
