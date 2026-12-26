import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { jsonError } from "@/lib/http";
import { requireCustomerAuth } from "@/lib/marketplace/auth-guard";
import { acknowledgeReceipt } from "@/lib/marketplace/receipts-disputes";

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const auth = await requireCustomerAuth(req, db);
    const receipt = await acknowledgeReceipt(db, {
      customerId: auth.id,
      bookingId: id,
    });
    return NextResponse.json({ receipt });
  } catch (err) {
    return jsonError(err);
  }
}
