import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { receipts } from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { requireCustomerAuth } from "@/lib/marketplace/auth-guard";
import { assertCustomerOwnsBooking } from "@/lib/marketplace/permissions";

export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const auth = await requireCustomerAuth(req, db);
    await assertCustomerOwnsBooking(db, auth.id, id);

    const [receipt] = await db
      .select()
      .from(receipts)
      .where(eq(receipts.bookingId, id));
    if (!receipt) {
      throw new AppError("Receipt not issued yet.", 404, "NOT_FOUND");
    }
    return NextResponse.json({ receipt });
  } catch (err) {
    return jsonError(err);
  }
}
