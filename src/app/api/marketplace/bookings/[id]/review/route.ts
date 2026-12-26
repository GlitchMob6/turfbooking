import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { jsonError } from "@/lib/http";
import { requireCustomerAuth } from "@/lib/marketplace/auth-guard";
import { submitVerifiedReview } from "@/lib/marketplace/receipts-disputes";

const reviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).optional(),
});

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const auth = await requireCustomerAuth(req, db);
    const body = reviewSchema.parse(await req.json());
    const review = await submitVerifiedReview(db, {
      customerId: auth.id,
      bookingId: id,
      rating: body.rating,
      comment: body.comment,
    });
    return NextResponse.json({ review }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
