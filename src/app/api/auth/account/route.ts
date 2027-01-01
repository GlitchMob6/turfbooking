import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { clearUserSessionCookie } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import {
  deleteCustomerAccountSafely,
  requireCustomerAuth,
} from "@/lib/marketplace/auth-guard";

export async function DELETE(req: Request) {
  try {
    const db = await getDb();
    const auth = await requireCustomerAuth(req, db);
    const result = await deleteCustomerAccountSafely(db, auth.id);

    if (!result.deleted) {
      return NextResponse.json(
        {
          error:
            "Resolve active bookings, unpaid obligations, or open disputes before deleting your account.",
          code: "ACTIVE_BOOKINGS_EXIST",
          blockingBookings: result.blockingBookings,
          openDisputeCount: result.openDisputeCount,
        },
        { status: 409 }
      );
    }

    if (auth.authMode === "COOKIE") {
      await clearUserSessionCookie();
    }

    return NextResponse.json({ deleted: true });
  } catch (err) {
    return jsonError(err);
  }
}
