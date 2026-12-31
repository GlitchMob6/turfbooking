import { NextResponse } from "next/server";
import { inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { marketplaceBookings } from "@/db/schema";
import { processPendingRefundAttempts } from "@/lib/cashfree";
import { expireOverdueHolds } from "@/lib/bookings";
import { safeEqualHex } from "@/lib/crypto";
import { getCronSecret } from "@/lib/env";
import {
  expirePendingApprovals,
  expirePendingPayments,
  processAttendanceRemindersAndAutoCancel,
} from "@/lib/marketplace/booking-lifecycle";
import { dispatchNotificationToSubject } from "@/lib/marketplace/notifications";

async function handle(req: Request) {
  const auth = req.headers.get("authorization") || "";
  const expected = `Bearer ${getCronSecret()}`;
  if (!safeEqualHex(auth, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = await getDb();
  const now = new Date();

  // Preserve legacy single-arena hold expiry untouched
  const legacyResult = await expireOverdueHolds(db);

  // Marketplace cron sweeps (idempotent, transactional)
  const expiredPendingPayments = await expirePendingPayments(db, now);
  const approvalSweep = await expirePendingApprovals(db, now);
  const attendanceSweep = await processAttendanceRemindersAndAutoCancel(db, now);

  // Best-effort notification dispatches for attendance reminders & auto-cancels
  const notifyIds = [
    ...attendanceSweep.reminded30m.map((id) => ({
      id,
      type: "ATTENDANCE_REMINDER_30M" as const,
      title: "Confirm attendance (30m)",
      body: "Please confirm you are attending your upcoming booking.",
    })),
    ...attendanceSweep.reminded10m.map((id) => ({
      id,
      type: "ATTENDANCE_REMINDER_10M" as const,
      title: "Final reminder (10m)",
      body: "Confirm now or your booking will auto-cancel 5 min before start.",
    })),
    ...attendanceSweep.autoCancelled.map((id) => ({
      id,
      type: "AUTO_CANCELLED_NO_CONFIRM" as const,
      title: "Booking auto-cancelled",
      body: "No attendance confirmation was received before the cutoff.",
    })),
  ];

  if (notifyIds.length > 0) {
    const uniqueIds = Array.from(new Set(notifyIds.map((n) => n.id)));
    const rows = await db
      .select({
        id: marketplaceBookings.id,
        customerId: marketplaceBookings.customerId,
      })
      .from(marketplaceBookings)
      .where(inArray(marketplaceBookings.id, uniqueIds));
    const customerByBooking = new Map(rows.map((r) => [r.id, r.customerId]));

    for (const item of notifyIds) {
      const cid = customerByBooking.get(item.id);
      if (!cid) continue;
      await dispatchNotificationToSubject(db, {
        subjectType: "USER",
        subjectId: cid,
        dedupeKey: `${item.type}:${item.id}`,
        payload: {
          type: item.type,
          title: item.title,
          body: item.body,
          bookingId: item.id,
          route: `/bookings/${item.id}`,
        },
      });
    }
  }

  // Non-fatal refund retry/reconciliation sweep
  let refundSweep = { processed: 0, succeeded: 0, failed: 0 };
  try {
    refundSweep = await processPendingRefundAttempts(db, now);
  } catch {
    // Keep cron hold/approval sweeps healthy even during transient gateway outages
  }

  return NextResponse.json({
    ok: true,
    ...legacyResult,
    marketplace: {
      expiredPendingPayments,
      expiredApprovals: approvalSweep.expiredCount,
      approvalRefundsInitiated: approvalSweep.refundedCount,
      reminded30m: attendanceSweep.reminded30m.length,
      reminded10m: attendanceSweep.reminded10m.length,
      autoCancelledNoConfirm: attendanceSweep.autoCancelled.length,
      refundSweep,
    },
  });
}

export const GET = handle;
export const POST = handle;
