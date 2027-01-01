import { and, eq, inArray, isNull, lte, or } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  auditLogs,
  commissionLedger,
  financialLedger,
  marketplaceBookings,
  owners,
  platformPolicies,
  receipts,
  refundAttempts,
  users,
  venueHolidays,
  venueSchedules,
  venues,
  type CancelPolicyTier,
  type CollectionMethod,
} from "@/db/schema";
import { AppError } from "@/lib/http";
import { generateBookingCode } from "@/lib/utils";
import {
  expandPackageToResourceIds,
  lockAndAllocatePackageResources,
  releaseBookingAllocations,
  type DbTx,
} from "./allocation";
import {
  assertCustomerOwnsBooking,
  assertVenuePermission,
  type AdminActor,
} from "./permissions";
import { notifyVenueTeamOfRequest } from "./notifications";
import {
  computeCommissionPaise,
  computeCustomerCancelRefundPercent,
  computeMarketplaceQuote,
  computeRefundAmountPaise,
} from "./pricing";
import { parseAndVerifyQrPayload } from "./qr";
import {
  addCalendarDays,
  computeHoursUntilStart,
  getDayOfWeekForDate,
  isWithinAdvanceBookingWindow,
  utcToVenueScheduleOffset,
} from "./timezone";

const DEFAULT_CHECKOUT_TTL_MINUTES = 10;
const DEFAULT_FREE_BOOKING_WARNING_LIMIT = 3;
const DEFAULT_FREE_BOOKING_RESTRICTION_DAYS = 7;

async function getPolicyValue<T>(
  tx: DbTx | AppDb,
  key: string,
  fallback: T
): Promise<T> {
  const [row] = await tx
    .select({ value: platformPolicies.value })
    .from(platformPolicies)
    .where(eq(platformPolicies.key, key));
  if (!row || row.value === undefined || row.value === null) return fallback;
  return row.value as T;
}

async function resolveScheduleForDate(
  db: AppDb,
  venueId: string,
  businessDate: string
): Promise<{
  openMinuteOfDay: number;
  totalOperatingMinutes: number;
  isClosed: boolean;
}> {
  const dow = getDayOfWeekForDate(businessDate);
  const rows = await db
    .select()
    .from(venueSchedules)
    .where(eq(venueSchedules.venueId, venueId));

  const specific = rows.find((r) => r.dayOfWeek === dow);
  const fallback = rows.find((r) => r.dayOfWeek === null);
  const picked = specific ?? fallback;

  if (!picked) {
    // Common default turf hours: 05:00 AM -> 01:00 AM next day (20 x 1-hr slots)
    return { openMinuteOfDay: 300, totalOperatingMinutes: 1200, isClosed: false };
  }
  return {
    openMinuteOfDay: picked.openMinuteOfDay,
    totalOperatingMinutes: picked.totalOperatingMinutes,
    isClosed: picked.isClosed,
  };
}

async function recordFullRefundIntent(
  tx: DbTx,
  booking: typeof marketplaceBookings.$inferSelect,
  ownerId: string,
  reason: string,
  actorType: "CUSTOMER" | "OWNER" | "MANAGER" | "STAFF" | "SUPER_ADMIN" | "SYSTEM",
  actorId: string | null,
  refundPaise: number,
  isPartial: boolean
): Promise<string | null> {
  if (refundPaise <= 0) return null;
  const [inserted] = await tx
    .insert(financialLedger)
    .values({
      bookingId: booking.id,
      venueId: booking.venueId,
      ownerId,
      entryType: isPartial ? "REFUND_INITIATED_PARTIAL" : "REFUND_INITIATED_FULL",
      direction: "DEBIT",
      amountPaise: refundPaise,
      referenceId: booking.bookingCode,
      reason,
      actorType,
      actorId,
    })
    .returning({ id: financialLedger.id });
  return inserted?.id ?? null;
}

async function applyFreeBookingWarning(
  tx: DbTx,
  customerId: string | null,
  now: Date
): Promise<{ warningCount: number; restricted: boolean }> {
  if (!customerId) return { warningCount: 0, restricted: false };

  const threshold = Number(
    await getPolicyValue<number>(
      tx,
      "free_booking_warning_threshold",
      DEFAULT_FREE_BOOKING_WARNING_LIMIT
    )
  );
  const restrictionDays = Number(
    await getPolicyValue<number>(
      tx,
      "free_booking_restriction_days",
      DEFAULT_FREE_BOOKING_RESTRICTION_DAYS
    )
  );

  const [user] = await tx
    .select()
    .from(users)
    .where(eq(users.id, customerId))
    .for("update");
  if (!user) return { warningCount: 0, restricted: false };

  const nextWarnings = (user.warningCount ?? 0) + 1;
  const shouldRestrict = nextWarnings >= threshold;
  const restrictedUntil = shouldRestrict
    ? new Date(now.getTime() + restrictionDays * 24 * 60 * 60 * 1000)
    : user.freeBookingRestrictedUntil;

  await tx
    .update(users)
    .set({
      warningCount: nextWarnings,
      noShowCount: (user.noShowCount ?? 0) + 1,
      freeBookingRestrictedUntil: restrictedUntil,
      updatedAt: now,
    })
    .where(eq(users.id, customerId));

  return { warningCount: nextWarnings, restricted: shouldRestrict };
}

/**
 * Step 1: Customer submits a booking request.
 * - NEVER auto-confirms a booking.
 * - If reservation fee is MANDATORY or OPTIONAL & selected -> PENDING_PAYMENT.
 * - Otherwise -> PENDING_APPROVAL (default 15m manual approval deadline).
 * - Bookings within 60m skip attendance reminders, NEVER skipping approval.
 */
export async function submitBookingRequest(
  db: AppDb,
  params: {
    customerId: string;
    venueId: string;
    packageId: string;
    businessDate: string;
    startAt: Date;
    endAt: Date;
    payReservationFee?: boolean;
    idempotencyKey?: string;
    notes?: string;
    now?: Date;
  }
) {
  const now = params.now ?? new Date();

  // Idempotency return before allocating
  if (params.idempotencyKey) {
    const [existing] = await db
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.idempotencyKey, params.idempotencyKey));
    if (existing) {
      return { booking: existing, deduplicated: true };
    }
  }

  const [customer] = await db
    .select()
    .from(users)
    .where(eq(users.id, params.customerId));
  if (!customer || customer.isBlocked || customer.deletedAt) {
    throw new AppError("Customer account cannot create bookings.", 403, "USER_BLOCKED");
  }
  if (!customer.phoneE164) {
    throw new AppError(
      "Please verify your mobile number before booking (required for Cashfree UPI checkout and venue contact).",
      400,
      "PHONE_REQUIRED"
    );
  }
  const customerPhoneE164 = customer.phoneE164;

  const [venue] = await db
    .select()
    .from(venues)
    .where(eq(venues.id, params.venueId));
  if (!venue || venue.status !== "ACTIVE") {
    throw new AppError("Venue is not accepting bookings.", 404, "NOT_FOUND");
  }

  const schedule = await resolveScheduleForDate(db, venue.id, params.businessDate);
  if (schedule.isClosed) {
    throw new AppError("Venue is closed on the selected day.", 400, "VALIDATION_ERROR");
  }

  // Check full-day holidays on businessDate, plus partial-day holidays on businessDate
  // or next calendar date (for overnight schedules crossing midnight).
  const holidays = await db
    .select()
    .from(venueHolidays)
    .where(
      and(
        eq(venueHolidays.venueId, venue.id),
        inArray(venueHolidays.holidayDate, [
          params.businessDate,
          addCalendarDays(params.businessDate, 1),
        ])
      )
    );
  for (const h of holidays) {
    if (h.isFullDay && h.holidayDate === params.businessDate) {
      throw new AppError(`Venue closed: ${h.reason}`, 409, "RESOURCE_CONFLICT");
    }
    if (
      !h.isFullDay &&
      h.startAt &&
      h.endAt &&
      h.startAt.getTime() < params.endAt.getTime() &&
      h.endAt.getTime() > params.startAt.getTime()
    ) {
      throw new AppError(`Venue blocked: ${h.reason}`, 409, "RESOURCE_CONFLICT");
    }
  }

  if (
    !isWithinAdvanceBookingWindow({
      businessDate: params.businessDate,
      timezone: venue.timezone,
      advanceBookingDays: venue.advanceBookingDays,
      openMinuteOfDay: schedule.openMinuteOfDay,
      totalOperatingMinutes: schedule.totalOperatingMinutes,
      now,
    })
  ) {
    throw new AppError(
      `Date is outside this venue's ${venue.advanceBookingDays}-day advance booking window.`,
      400,
      "VALIDATION_ERROR"
    );
  }

  if (params.startAt.getTime() <= now.getTime()) {
    throw new AppError("Cannot request a slot that has already started.", 400, "VALIDATION_ERROR");
  }

  const startOffset = utcToVenueScheduleOffset(
    params.businessDate,
    schedule.openMinuteOfDay,
    params.startAt,
    venue.timezone
  );
  const endOffset = utcToVenueScheduleOffset(
    params.businessDate,
    schedule.openMinuteOfDay,
    params.endAt,
    venue.timezone
  );
  const durationMinutes = endOffset - startOffset;

  if (startOffset < 0 || endOffset > schedule.totalOperatingMinutes) {
    throw new AppError(
      "Selected slot is outside this venue's operating hours.",
      400,
      "VALIDATION_ERROR"
    );
  }
  if (
    startOffset % venue.slotStepMinutes !== 0 ||
    endOffset % venue.slotStepMinutes !== 0
  ) {
    throw new AppError(
      `Slots must align to ${venue.slotStepMinutes}-minute increments.`,
      400,
      "VALIDATION_ERROR"
    );
  }
  if (durationMinutes < venue.minBookingMinutes) {
    throw new AppError(
      `Minimum booking duration is ${venue.minBookingMinutes} minutes.`,
      400,
      "VALIDATION_ERROR"
    );
  }
  if (durationMinutes > venue.maxBookingMinutes) {
    throw new AppError(
      `Maximum booking duration is ${venue.maxBookingMinutes} minutes.`,
      400,
      "VALIDATION_ERROR"
    );
  }

  const resourceIds = await expandPackageToResourceIds(
    db,
    venue.id,
    params.packageId
  );

  const quote = await computeMarketplaceQuote(db, {
    venueId: venue.id,
    packageId: params.packageId,
    businessDate: params.businessDate,
    startOffsetMinutes: startOffset,
    endOffsetMinutes: endOffset,
    slotStepMinutes: venue.slotStepMinutes,
    resourceCount: resourceIds.length,
  });

  const wantsFee =
    venue.reservationFeeMode === "MANDATORY" ||
    (venue.reservationFeeMode === "OPTIONAL" && Boolean(params.payReservationFee));
  const reservationFeePaise = wantsFee ? quote.suggestedReservationFeePaise : 0;
  const requiresPayment = reservationFeePaise > 0;

  if (
    !requiresPayment &&
    customer.freeBookingRestrictedUntil &&
    customer.freeBookingRestrictedUntil.getTime() > now.getTime()
  ) {
    throw new AppError(
      "Free reservations are temporarily restricted on your account due to repeated no-shows. Please select a reservation fee option.",
      403,
      "FREE_BOOKING_RESTRICTED"
    );
  }

  const defaultApprovalMinutes = Number(
    await getPolicyValue<number>(db, "default_approval_deadline_minutes", 15)
  );
  const approvalMinutes = venue.approvalDeadlineMinutes || defaultApprovalMinutes;
  const skipLeadMinutes = Number(
    await getPolicyValue<number>(db, "attendance_skip_lead_minutes", 60)
  );
  const leadMinutes = (params.startAt.getTime() - now.getTime()) / 60000;
  // Attendance reminders skipped <60m before start; mandatory approval is NEVER skipped!
  const skipAttendanceReminders = leadMinutes < skipLeadMinutes;

  const status = requiresPayment ? "PENDING_PAYMENT" : "PENDING_APPROVAL";
  const feeStatus =
    venue.reservationFeeMode === "NONE"
      ? "NOT_REQUIRED"
      : requiresPayment
        ? "PENDING"
        : "OPTIONAL_UNPAID";

  const booking = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(marketplaceBookings)
      .values({
        bookingCode: generateBookingCode(params.businessDate),
        venueId: venue.id,
        packageId: params.packageId,
        customerId: customer.id,
        source: "ONLINE",
        customerName: customer.username || "Player",
        customerPhone: customerPhoneE164,
        venueTimezone: venue.timezone,
        businessDate: params.businessDate,
        startAt: params.startAt,
        endAt: params.endAt,
        durationMinutes,
        status,
        checkoutExpiresAt: requiresPayment
          ? new Date(now.getTime() + DEFAULT_CHECKOUT_TTL_MINUTES * 60_000)
          : null,
        approvalDeadlineAt: requiresPayment
          ? null
          : new Date(now.getTime() + approvalMinutes * 60_000),
        skipAttendanceReminders,
        subtotalPaise: quote.subtotalPaise,
        discountPaise: quote.discountPaise,
        totalPaise: quote.totalPaise,
        reservationFeeMode: venue.reservationFeeMode,
        reservationFeeStatus: feeStatus,
        reservationFeePaise,
        remainingDuePaise: quote.totalPaise, // deducted only once PAID
        collectionStatus: "DUE",
        priceBreakdown: quote.breakdown,
        idempotencyKey: params.idempotencyKey ?? null,
        notes: params.notes ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await lockAndAllocatePackageResources(tx, {
      bookingId: inserted!.id,
      venueId: venue.id,
      packageId: params.packageId,
      startAt: params.startAt,
      endAt: params.endAt,
    });

    await tx.insert(financialLedger).values({
      bookingId: inserted!.id,
      venueId: venue.id,
      ownerId: venue.ownerId,
      entryType: "BOOKING_TOTAL_QUOTED",
      direction: "CREDIT",
      amountPaise: quote.totalPaise,
      referenceId: inserted!.bookingCode,
      reason: "Server-computed quote at booking request submission",
      actorType: "CUSTOMER",
      actorId: customer.id,
      createdAt: now,
    });

    return inserted!;
  });

  if (booking.status === "PENDING_APPROVAL") {
    await notifyVenueTeamOfRequest(db, {
      bookingId: booking.id,
      bookingCode: booking.bookingCode,
      venueId: booking.venueId,
      customerName: booking.customerName,
      businessDate: booking.businessDate,
      totalPaise: booking.totalPaise,
    });
  }

  return { booking, deduplicated: false };
}

/**
 * Authoritative payment-captured handler (called by verified webhook / Phase 3 Cashfree).
 * - If booking is PENDING_PAYMENT: transitions to PENDING_APPROVAL (NEVER APPROVED!).
 * - Deducts paid reservation fee from remainingDuePaise.
 * - If booking is already invalid (PAYMENT_FAILED, APPROVAL_EXPIRED, REJECTED, CANCELLED_*):
 *   NEVER confirms it; records REFUND_PENDING 100% + ledger entry safely.
 * - Idempotent if already marked PAID.
 */
export async function markReservationFeeCaptured(
  db: AppDb,
  params: {
    bookingId: string;
    paidAmountPaise: number;
    paymentReferenceId: string;
    now?: Date;
  }
) {
  const now = params.now ?? new Date();

  const result = await db.transaction(async (tx) => {
    const [booking] = await tx
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, params.bookingId))
      .for("update");
    if (!booking) {
      throw new AppError("Booking not found.", 404, "NOT_FOUND");
    }

    // Strict idempotency
    if (
      booking.reservationFeeStatus === "PAID" ||
      booking.reservationFeeStatus === "REFUND_PENDING" ||
      booking.reservationFeeStatus === "REFUNDED"
    ) {
      return { booking, outcome: "DUPLICATE_NOOP" as const };
    }

    const [venue] = await tx
      .select()
      .from(venues)
      .where(eq(venues.id, booking.venueId));
    if (!venue) {
      throw new AppError("Venue not found.", 404, "NOT_FOUND");
    }

    await tx.insert(financialLedger).values({
      bookingId: booking.id,
      venueId: booking.venueId,
      ownerId: venue.ownerId,
      entryType: "RESERVATION_FEE_CAPTURED",
      direction: "CREDIT",
      amountPaise: params.paidAmountPaise,
      referenceId: params.paymentReferenceId,
      reason: "Verified online reservation fee capture",
      actorType: "SYSTEM",
      actorId: null,
      createdAt: now,
    });

    // Late or post-invalidation capture MUST refund 100% and NEVER confirm the booking
    if (booking.status !== "PENDING_PAYMENT") {
      await recordFullRefundIntent(
        tx,
        booking,
        venue.ownerId,
        `Late payment capture after booking entered ${booking.status} — 100% refund required.`,
        "SYSTEM",
        null,
        params.paidAmountPaise,
        false
      );

      const [refundedBooking] = await tx
        .update(marketplaceBookings)
        .set({
          reservationFeeStatus: "REFUND_PENDING",
          updatedAt: now,
        })
        .where(eq(marketplaceBookings.id, booking.id))
        .returning();

      return { booking: refundedBooking!, outcome: "LATE_CAPTURE_REFUND_PENDING" as const };
    }

    // Valid capture -> move strictly to PENDING_APPROVAL (NEVER APPROVED!)
    const deadlineAt = new Date(
      now.getTime() + (venue.approvalDeadlineMinutes || 15) * 60_000
    );
    const remainingDuePaise = Math.max(0, booking.totalPaise - params.paidAmountPaise);

    const [updated] = await tx
      .update(marketplaceBookings)
      .set({
        status: "PENDING_APPROVAL",
        reservationFeeStatus: "PAID",
        reservationFeePaise: params.paidAmountPaise,
        remainingDuePaise,
        checkoutExpiresAt: null,
        approvalDeadlineAt: deadlineAt,
        updatedAt: now,
      })
      .where(eq(marketplaceBookings.id, booking.id))
      .returning();

    return { booking: updated!, outcome: "MOVED_TO_PENDING_APPROVAL" as const };
  });

  if (result.outcome === "MOVED_TO_PENDING_APPROVAL") {
    await notifyVenueTeamOfRequest(db, {
      bookingId: result.booking.id,
      bookingCode: result.booking.bookingCode,
      venueId: result.booking.venueId,
      customerName: result.booking.customerName,
      businessDate: result.booking.businessDate,
      totalPaise: result.booking.totalPaise,
    });
  }

  return result;
}

/**
 * Owner or authorized Manager manually approves a PENDING_APPROVAL request.
 */
export async function approveBookingRequest(
  db: AppDb,
  actor: AdminActor,
  params: { bookingId: string; now?: Date }
) {
  const now = params.now ?? new Date();

  const [pre] = await db
    .select({ venueId: marketplaceBookings.venueId })
    .from(marketplaceBookings)
    .where(eq(marketplaceBookings.id, params.bookingId));
  if (!pre) throw new AppError("Booking not found.", 404, "NOT_FOUND");

  await assertVenuePermission(db, actor, pre.venueId, "bookings.approve");

  return db.transaction(async (tx) => {
    const [booking] = await tx
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, params.bookingId))
      .for("update");
    if (!booking) throw new AppError("Booking not found.", 404, "NOT_FOUND");

    if (booking.status !== "PENDING_APPROVAL") {
      throw new AppError(
        `Cannot approve booking in status ${booking.status}.`,
        409,
        "INVALID_STATE_TRANSITION"
      );
    }
    if (
      booking.approvalDeadlineAt &&
      booking.approvalDeadlineAt.getTime() <= now.getTime()
    ) {
      throw new AppError(
        "Approval deadline has already expired.",
        409,
        "INVALID_STATE_TRANSITION"
      );
    }

    const [updated] = await tx
      .update(marketplaceBookings)
      .set({
        status: "APPROVED",
        approvedByAdminId: actor.id,
        approvedAt: now,
        updatedAt: now,
      })
      .where(eq(marketplaceBookings.id, booking.id))
      .returning();

    return updated!;
  });
}

/**
 * Owner or authorized Manager rejects a PENDING_APPROVAL request.
 * Releases all physical allocations and triggers 100% reservation-fee refund if paid.
 */
export async function rejectBookingRequest(
  db: AppDb,
  actor: AdminActor,
  params: { bookingId: string; reason: string; now?: Date }
) {
  const now = params.now ?? new Date();

  const [pre] = await db
    .select({ venueId: marketplaceBookings.venueId })
    .from(marketplaceBookings)
    .where(eq(marketplaceBookings.id, params.bookingId));
  if (!pre) throw new AppError("Booking not found.", 404, "NOT_FOUND");

  await assertVenuePermission(db, actor, pre.venueId, "bookings.approve");

  return db.transaction(async (tx) => {
    const [booking] = await tx
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, params.bookingId))
      .for("update");
    if (!booking) throw new AppError("Booking not found.", 404, "NOT_FOUND");

    if (booking.status !== "PENDING_APPROVAL") {
      throw new AppError(
        `Cannot reject booking in status ${booking.status}.`,
        409,
        "INVALID_STATE_TRANSITION"
      );
    }

    const [venue] = await tx
      .select({ ownerId: venues.ownerId })
      .from(venues)
      .where(eq(venues.id, booking.venueId));

    await releaseBookingAllocations(tx, booking.id);

    const needsRefund =
      booking.reservationFeeStatus === "PAID" && booking.reservationFeePaise > 0;
    if (needsRefund) {
      await recordFullRefundIntent(
        tx,
        booking,
        venue!.ownerId,
        `Booking rejected by venue: ${params.reason}`,
        actor.role === "SUPER_ADMIN" ? "SUPER_ADMIN" : actor.role === "OWNER" ? "OWNER" : "MANAGER",
        actor.id,
        booking.reservationFeePaise,
        false
      );
    }

    const [updated] = await tx
      .update(marketplaceBookings)
      .set({
        status: "REJECTED",
        rejectedReason: params.reason,
        reservationFeeStatus: needsRefund
          ? "REFUND_PENDING"
          : booking.reservationFeeStatus,
        collectionStatus: "NOT_DUE",
        updatedAt: now,
      })
      .where(eq(marketplaceBookings.id, booking.id))
      .returning();

    return {
      booking: updated!,
      refundPaise: needsRefund ? booking.reservationFeePaise : 0,
    };
  });
}

/**
 * Scheduled sweep: expires overdue PENDING_PAYMENT checkouts.
 */
export async function expirePendingPayments(
  db: AppDb,
  now: Date = new Date()
): Promise<number> {
  const overdue = await db
    .select({ id: marketplaceBookings.id })
    .from(marketplaceBookings)
    .where(
      and(
        eq(marketplaceBookings.status, "PENDING_PAYMENT"),
        lte(marketplaceBookings.checkoutExpiresAt, now)
      )
    );

  let count = 0;
  for (const row of overdue) {
    await db.transaction(async (tx) => {
      const [b] = await tx
        .select()
        .from(marketplaceBookings)
        .where(eq(marketplaceBookings.id, row.id))
        .for("update");
      if (!b || b.status !== "PENDING_PAYMENT") return;

      await releaseBookingAllocations(tx, b.id);
      await tx
        .update(marketplaceBookings)
        .set({
          status: "PAYMENT_FAILED",
          reservationFeeStatus: "FAILED",
          collectionStatus: "NOT_DUE",
          updatedAt: now,
        })
        .where(eq(marketplaceBookings.id, b.id));
      count += 1;
    });
  }
  return count;
}

/**
 * Scheduled sweep: expires overdue PENDING_APPROVAL requests (15m default),
 * releases all physical allocations, and triggers 100% reservation-fee refund if paid.
 */
export async function expirePendingApprovals(
  db: AppDb,
  now: Date = new Date()
): Promise<{ expiredCount: number; refundedCount: number }> {
  const overdue = await db
    .select({ id: marketplaceBookings.id })
    .from(marketplaceBookings)
    .where(
      and(
        eq(marketplaceBookings.status, "PENDING_APPROVAL"),
        lte(marketplaceBookings.approvalDeadlineAt, now)
      )
    );

  let expiredCount = 0;
  let refundedCount = 0;

  for (const row of overdue) {
    await db.transaction(async (tx) => {
      const [b] = await tx
        .select()
        .from(marketplaceBookings)
        .where(eq(marketplaceBookings.id, row.id))
        .for("update");
      if (!b || b.status !== "PENDING_APPROVAL") return;

      const [venue] = await tx
        .select({ ownerId: venues.ownerId })
        .from(venues)
        .where(eq(venues.id, b.venueId));

      await releaseBookingAllocations(tx, b.id);

      const needsRefund =
        b.reservationFeeStatus === "PAID" && b.reservationFeePaise > 0;
      if (needsRefund) {
        await recordFullRefundIntent(
          tx,
          b,
          venue!.ownerId,
          "Owner/manager failed to approve before deadline — 100% refund.",
          "SYSTEM",
          null,
          b.reservationFeePaise,
          false
        );
        refundedCount += 1;
      }

      await tx
        .update(marketplaceBookings)
        .set({
          status: "APPROVAL_EXPIRED",
          reservationFeeStatus: needsRefund
            ? "REFUND_PENDING"
            : b.reservationFeeStatus,
          collectionStatus: "NOT_DUE",
          updatedAt: now,
        })
        .where(eq(marketplaceBookings.id, b.id));
      expiredCount += 1;
    });
  }

  return { expiredCount, refundedCount };
}

/**
 * Customer cancellation:
 * - While PENDING_APPROVAL: 100% reservation-fee refund.
 * - After APPROVED / ATTENDANCE_CONFIRMED: venue tiers floored by platform standard
 *   (>24h: 100%, 4-24h: 50%, <4h: 0%).
 */
export async function cancelBookingByCustomer(
  db: AppDb,
  params: {
    customerId: string;
    bookingId: string;
    reason?: string;
    now?: Date;
  }
) {
  const now = params.now ?? new Date();
  await assertCustomerOwnsBooking(db, params.customerId, params.bookingId);

  return db.transaction(async (tx) => {
    const [booking] = await tx
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, params.bookingId))
      .for("update");
    if (!booking) throw new AppError("Booking not found.", 404, "NOT_FOUND");

    const cancellable = [
      "PENDING_PAYMENT",
      "PENDING_APPROVAL",
      "APPROVED",
      "ATTENDANCE_CONFIRMED",
    ];
    if (!cancellable.includes(booking.status)) {
      throw new AppError(
        `Cannot cancel booking in status ${booking.status}.`,
        409,
        "INVALID_STATE_TRANSITION"
      );
    }

    const [venue] = await tx
      .select()
      .from(venues)
      .where(eq(venues.id, booking.venueId));
    const [owner] = await tx
      .select()
      .from(owners)
      .where(eq(owners.id, venue!.ownerId));

    const platformTiers = await getPolicyValue<CancelPolicyTier[] | null>(
      tx,
      "default_cancel_refund_schedule",
      null
    );

    const hoursBefore = computeHoursUntilStart(booking.startAt, now);
    const refundPercent =
      booking.status === "PENDING_APPROVAL" || booking.status === "PENDING_PAYMENT"
        ? 100
        : computeCustomerCancelRefundPercent({
            hoursBeforeStart: hoursBefore,
            venueTiers: venue!.cancelPolicyJson,
            platformTiers,
          });

    const feePaid =
      booking.reservationFeeStatus === "PAID" ? booking.reservationFeePaise : 0;
    const refundPaise = computeRefundAmountPaise(feePaid, refundPercent);

    await releaseBookingAllocations(tx, booking.id);

    let nextFeeStatus = booking.reservationFeeStatus;
    if (feePaid > 0) {
      if (refundPaise > 0) {
        await recordFullRefundIntent(
          tx,
          booking,
          venue!.ownerId,
          `Customer cancellation (${refundPercent}% refund per policy)`,
          "CUSTOMER",
          params.customerId,
          refundPaise,
          refundPercent < 100
        );
        nextFeeStatus = "REFUND_PENDING";
      } else {
        await tx.insert(financialLedger).values({
          bookingId: booking.id,
          venueId: booking.venueId,
          ownerId: venue!.ownerId,
          entryType: "FEE_FORFEITED",
          direction: "CREDIT",
          amountPaise: feePaid,
          referenceId: booking.bookingCode,
          reason: "Late cancellation (<4h) — 0% refund per policy",
          actorType: "CUSTOMER",
          actorId: params.customerId,
          createdAt: now,
        });
        nextFeeStatus = "FORFEITED";
      }
    }

    // Cancelled commission default is 0% (owner.cancelledCommissionBps)
    if (owner && owner.cancelledCommissionBps > 0 && feePaid > refundPaise) {
      const retainedBase = feePaid - refundPaise;
      const comm = computeCommissionPaise(retainedBase, owner.cancelledCommissionBps);
      if (comm > 0) {
        await tx.insert(commissionLedger).values({
          ownerId: owner.id,
          venueId: booking.venueId,
          bookingId: booking.id,
          entryType: "CANCELLATION_ADJUSTMENT",
          rateBps: owner.cancelledCommissionBps,
          baseAmountPaise: retainedBase,
          amountPaise: comm,
          reason: "Cancellation commission per platform config",
          actorType: "SYSTEM",
          createdAt: now,
        });
      }
    }

    const [updated] = await tx
      .update(marketplaceBookings)
      .set({
        status: "CANCELLED_BY_CUSTOMER",
        cancelledAt: now,
        cancelledReason: params.reason ?? "Cancelled by customer",
        reservationFeeStatus: nextFeeStatus,
        collectionStatus: "NOT_DUE",
        updatedAt: now,
      })
      .where(eq(marketplaceBookings.id, booking.id))
      .returning();

    return {
      booking: updated!,
      refundPercent,
      refundPaise,
    };
  });
}

export function buildDeterministicRefundId(
  bookingId: string,
  reasonCode: string
): string {
  const safeReason =
    reasonCode
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "")
      .slice(0, 16) || "refund";
  return `rfnd_${bookingId.replace(/-/g, "").slice(0, 16)}_${safeReason}`;
}

/**
 * Venue-initiated cancellation (Owner / Manager w/ bookings.manage / Super Admin) -> 100% refund.
 */
export async function cancelBookingByVenue(
  db: AppDb,
  actor: AdminActor,
  params: {
    bookingId: string;
    reason: string;
    actorLabel?: string;
    now?: Date;
  }
) {
  const now = params.now ?? new Date();
  const [pre] = await db
    .select({ venueId: marketplaceBookings.venueId })
    .from(marketplaceBookings)
    .where(eq(marketplaceBookings.id, params.bookingId));
  if (!pre) throw new AppError("Booking not found.", 404, "NOT_FOUND");

  await assertVenuePermission(db, actor, pre.venueId, "bookings.manage");

  return db.transaction(async (tx) => {
    const [booking] = await tx
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, params.bookingId))
      .for("update");
    if (!booking) throw new AppError("Booking not found.", 404, "NOT_FOUND");

    if (
      !["PENDING_APPROVAL", "APPROVED", "ATTENDANCE_CONFIRMED"].includes(
        booking.status
      )
    ) {
      throw new AppError(
        `Cannot cancel booking in status ${booking.status}.`,
        409,
        "INVALID_STATE_TRANSITION"
      );
    }

    const [venue] = await tx
      .select({ ownerId: venues.ownerId })
      .from(venues)
      .where(eq(venues.id, booking.venueId));

    await releaseBookingAllocations(tx, booking.id);
    const needsRefund =
      booking.reservationFeeStatus === "PAID" && booking.reservationFeePaise > 0;
    let refundId: string | null = null;
    if (needsRefund) {
      const ledgerEntryId = await recordFullRefundIntent(
        tx,
        booking,
        venue!.ownerId,
        `Cancelled by venue: ${params.reason}`,
        actor.role === "SUPER_ADMIN"
          ? "SUPER_ADMIN"
          : actor.role === "OWNER"
            ? "OWNER"
            : actor.role === "MANAGER"
              ? "MANAGER"
              : "STAFF",
        actor.id,
        booking.reservationFeePaise,
        false
      );

      const deterministicRefundId = buildDeterministicRefundId(
        booking.id,
        "venue_cancel"
      );
      await tx
        .insert(refundAttempts)
        .values({
          refundId: deterministicRefundId,
          bookingId: booking.id,
          ledgerEntryId,
          orderId: `${booking.bookingCode}-FEE`,
          amountPaise: booking.reservationFeePaise,
          currency: "INR",
          reason: `Cancelled by venue: ${params.reason}`.slice(0, 240),
          status: "PENDING",
          attempts: 0,
          nextRetryAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({ target: refundAttempts.refundId });
      refundId = deterministicRefundId;
    }

    const [updated] = await tx
      .update(marketplaceBookings)
      .set({
        status: "CANCELLED_BY_VENUE",
        cancelledAt: now,
        cancelledReason: params.reason,
        reservationFeeStatus: needsRefund
          ? "REFUND_PENDING"
          : booking.reservationFeeStatus,
        collectionStatus: "NOT_DUE",
        updatedAt: now,
      })
      .where(eq(marketplaceBookings.id, booking.id))
      .returning();

    await tx.insert(auditLogs).values({
      actorType: "ADMIN",
      actorId: actor.id,
      actorLabel: params.actorLabel ?? actor.role,
      action: "BOOKING_CANCELLED_BY_VENUE",
      entityType: "BOOKING",
      entityId: booking.id,
      afterJson: {
        bookingCode: booking.bookingCode,
        venueId: booking.venueId,
        refundPaise: needsRefund ? booking.reservationFeePaise : 0,
        refundId,
        reason: params.reason,
      },
      createdAt: now,
    });

    return {
      booking: updated!,
      refundPaise: needsRefund ? booking.reservationFeePaise : 0,
      refundId,
    };
  });
}

/**
 * Customer attendance confirmation (separate from approval & payment).
 * Default assumption: keeps an approved booking active without charging remaining amount
 * or requiring a second venue approval.
 */
export async function confirmAttendance(
  db: AppDb,
  params: { customerId: string; bookingId: string; now?: Date }
) {
  const now = params.now ?? new Date();
  await assertCustomerOwnsBooking(db, params.customerId, params.bookingId);

  return db.transaction(async (tx) => {
    const [booking] = await tx
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, params.bookingId))
      .for("update");
    if (!booking) throw new AppError("Booking not found.", 404, "NOT_FOUND");

    if (booking.status === "ATTENDANCE_CONFIRMED") {
      return booking; // Idempotent
    }
    if (booking.status !== "APPROVED") {
      throw new AppError(
        "Attendance can only be confirmed for an approved booking.",
        409,
        "INVALID_STATE_TRANSITION"
      );
    }

    const [updated] = await tx
      .update(marketplaceBookings)
      .set({
        status: "ATTENDANCE_CONFIRMED",
        attendanceConfirmedAt: now,
        updatedAt: now,
      })
      .where(eq(marketplaceBookings.id, booking.id))
      .returning();
    return updated!;
  });
}

/**
 * Scheduled attendance reminder & auto-cancel sweep (defaults: 30m, 10m, auto-cancel at 5m).
 * Skips bookings created within 60 minutes of start (skipAttendanceReminders === true).
 */
export async function processAttendanceRemindersAndAutoCancel(
  db: AppDb,
  now: Date = new Date()
): Promise<{
  reminded30m: string[];
  reminded10m: string[];
  autoCancelled: string[];
}> {
  const reminderThresholds = await getPolicyValue<number[]>(
    db,
    "attendance_reminder_minutes",
    [30, 10]
  );
  const firstMin = reminderThresholds[0] ?? 30;
  const finalMin = reminderThresholds[1] ?? 10;
  const autoCancelMin = Number(
    await getPolicyValue<number>(db, "attendance_auto_cancel_minutes", 5)
  );

  const candidates = await db
    .select()
    .from(marketplaceBookings)
    .where(
      and(
        eq(marketplaceBookings.status, "APPROVED"),
        eq(marketplaceBookings.skipAttendanceReminders, false),
        or(
          isNull(marketplaceBookings.attendanceReminded30mAt),
          isNull(marketplaceBookings.attendanceReminded10mAt),
          isNull(marketplaceBookings.attendanceConfirmedAt)
        )
      )
    );

  const reminded30m: string[] = [];
  const reminded10m: string[] = [];
  const autoCancelled: string[] = [];

  for (const c of candidates) {
    const minutesUntilStart = (c.startAt.getTime() - now.getTime()) / 60000;

    if (minutesUntilStart <= autoCancelMin) {
      await db.transaction(async (tx) => {
        const [b] = await tx
          .select()
          .from(marketplaceBookings)
          .where(eq(marketplaceBookings.id, c.id))
          .for("update");
        if (!b || b.status !== "APPROVED" || b.skipAttendanceReminders) return;

        const [venue] = await tx
          .select({ ownerId: venues.ownerId })
          .from(venues)
          .where(eq(venues.id, b.venueId));

        await releaseBookingAllocations(tx, b.id);

        const hadPaidFee =
          b.reservationFeeStatus === "PAID" && b.reservationFeePaise > 0;
        if (hadPaidFee) {
          await tx.insert(financialLedger).values({
            bookingId: b.id,
            venueId: b.venueId,
            ownerId: venue!.ownerId,
            entryType: "FEE_FORFEITED",
            direction: "CREDIT",
            amountPaise: b.reservationFeePaise,
            referenceId: b.bookingCode,
            reason: "Auto-cancelled 5m before start (no attendance confirmation)",
            actorType: "SYSTEM",
            createdAt: now,
          });
        } else {
          await applyFreeBookingWarning(tx, b.customerId, now);
        }

        await tx
          .update(marketplaceBookings)
          .set({
            status: "AUTO_CANCELLED_NO_CONFIRM",
            cancelledAt: now,
            cancelledReason: "No attendance confirmation received before cutoff.",
            reservationFeeStatus: hadPaidFee
              ? "FORFEITED"
              : b.reservationFeeStatus,
            collectionStatus: "NOT_DUE",
            updatedAt: now,
          })
          .where(eq(marketplaceBookings.id, b.id));
        autoCancelled.push(b.id);
      });
    } else if (minutesUntilStart <= finalMin && !c.attendanceReminded10mAt) {
      await db
        .update(marketplaceBookings)
        .set({ attendanceReminded10mAt: now, updatedAt: now })
        .where(eq(marketplaceBookings.id, c.id));
      reminded10m.push(c.id);
    } else if (minutesUntilStart <= firstMin && !c.attendanceReminded30mAt) {
      await db
        .update(marketplaceBookings)
        .set({ attendanceReminded30mAt: now, updatedAt: now })
        .where(eq(marketplaceBookings.id, c.id));
      reminded30m.push(c.id);
    }
  }

  return { reminded30m, reminded10m, autoCancelled };
}

const EARLY_CHECK_IN_WINDOW_MINUTES = 30;

/**
 * Staff/Manager/Owner checks customer in (QR scan OR manual fallback).
 * - Preserves BYT1:<bookingCode>:<sig12> protocol with constant-time HMAC check.
 * - Compares canonical bookingCode (never DB ID).
 * - Binds actor permission to booking.venueId.
 * - Enforces check-in window: 30m before startAt through endAt + lateArrivalGraceMinutes.
 * - Uses atomic conditional UPDATE ... RETURNING (no invalid UPDATE ... FOR UPDATE).
 * - Audits CHECK_IN_QR vs CHECK_IN_MANUAL_FALLBACK without logging raw QR signatures.
 */
export async function checkInBooking(
  db: AppDb,
  actor: AdminActor,
  params: {
    bookingId: string;
    qrPayload?: string;
    manualOverride?: boolean;
    bookingCode?: string;
    reason?: string;
    now?: Date;
  }
) {
  const now = params.now ?? new Date();
  const [pre] = await db
    .select({
      venueId: marketplaceBookings.venueId,
      bookingCode: marketplaceBookings.bookingCode,
    })
    .from(marketplaceBookings)
    .where(eq(marketplaceBookings.id, params.bookingId));
  if (!pre) throw new AppError("Booking not found.", 404, "NOT_FOUND");

  await assertVenuePermission(db, actor, pre.venueId, "checkin.qr");

  const isQrCheckIn = Boolean(params.qrPayload && params.qrPayload.trim().length > 0);
  if (isQrCheckIn) {
    const parsed = parseAndVerifyQrPayload(params.qrPayload!);
    if (!parsed.valid) {
      throw new AppError(parsed.reason, 400, "INVALID_QR");
    }
    if (parsed.bookingCode !== pre.bookingCode.trim().toUpperCase()) {
      throw new AppError(
        "QR code does not match this booking.",
        409,
        "QR_BOOKING_MISMATCH"
      );
    }
  } else if (
    params.bookingCode &&
    params.bookingCode.trim().toUpperCase() !== pre.bookingCode.trim().toUpperCase()
  ) {
    throw new AppError(
      "Entered booking code does not match this booking.",
      409,
      "BOOKING_CODE_MISMATCH"
    );
  }

  return db.transaction(async (tx) => {
    const [b] = await tx
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, params.bookingId))
      .for("update");
    if (!b) throw new AppError("Booking not found.", 404, "NOT_FOUND");

    if (b.status === "CHECKED_IN" || b.checkedInAt) {
      throw new AppError(
        "This booking has already been checked in.",
        409,
        "ALREADY_CHECKED_IN"
      );
    }

    if (!["APPROVED", "ATTENDANCE_CONFIRMED"].includes(b.status)) {
      throw new AppError(
        `Cannot check in booking in status ${b.status}.`,
        409,
        "INVALID_STATE_TRANSITION"
      );
    }

    const [venue] = await tx
      .select({ lateArrivalGraceMinutes: venues.lateArrivalGraceMinutes })
      .from(venues)
      .where(eq(venues.id, b.venueId));
    const graceMinutes = Math.max(0, venue?.lateArrivalGraceMinutes ?? 15);
    const earliestCheckInMs =
      b.startAt.getTime() - EARLY_CHECK_IN_WINDOW_MINUTES * 60_000;
    const latestCheckInMs = b.endAt.getTime() + graceMinutes * 60_000;

    if (now.getTime() < earliestCheckInMs) {
      throw new AppError(
        `Check-in opens ${EARLY_CHECK_IN_WINDOW_MINUTES} minutes before booking start.`,
        409,
        "TOO_EARLY_TO_CHECK_IN"
      );
    }
    if (now.getTime() > latestCheckInMs) {
      throw new AppError(
        "Check-in window has expired for this booking.",
        409,
        "QR_EXPIRED"
      );
    }

    // Atomic one-time consumption scoped by booking id, venue id, canonical bookingCode & state
    const [updated] = await tx
      .update(marketplaceBookings)
      .set({
        status: "CHECKED_IN",
        checkedInAt: now,
        checkedInByAdminId: actor.id,
        updatedAt: now,
      })
      .where(
        and(
          eq(marketplaceBookings.id, b.id),
          eq(marketplaceBookings.venueId, b.venueId),
          eq(marketplaceBookings.bookingCode, b.bookingCode),
          inArray(marketplaceBookings.status, ["APPROVED", "ATTENDANCE_CONFIRMED"]),
          isNull(marketplaceBookings.checkedInAt)
        )
      )
      .returning();

    if (!updated) {
      throw new AppError(
        "This booking has already been checked in.",
        409,
        "ALREADY_CHECKED_IN"
      );
    }

    await tx.insert(auditLogs).values({
      actorType: "ADMIN",
      actorId: actor.id,
      actorLabel: actor.role,
      action: isQrCheckIn ? "CHECK_IN_QR" : "CHECK_IN_MANUAL_FALLBACK",
      entityType: "marketplace_booking",
      entityId: b.id,
      afterJson: {
        bookingCode: b.bookingCode,
        venueId: b.venueId,
        method: isQrCheckIn ? "QR" : "MANUAL",
        ...(params.reason?.trim() ? { reason: params.reason.trim().slice(0, 200) } : {}),
      },
      createdAt: now,
    });

    return updated;
  });
}

/**
 * Staff records completion & actual amount collected.
 * - Mandatory varianceReason if actualCollectedPaise != remainingDuePaise.
 * - Accrues 2% (owner.commissionRateBps) platform commission on ACTUAL collected amount.
 * - Generates immutable digital receipt snapshot for customer confirmation / dispute.
 */
export async function completeBookingAndRecordCollection(
  db: AppDb,
  actor: AdminActor,
  params: {
    bookingId: string;
    actualCollectedPaise: number;
    collectionMethod: CollectionMethod;
    varianceReason?: string;
    now?: Date;
  }
) {
  const now = params.now ?? new Date();
  if (!Number.isInteger(params.actualCollectedPaise) || params.actualCollectedPaise < 0) {
    throw new AppError(
      "Actual collected amount must be a non-negative integer in paise.",
      400,
      "VALIDATION_ERROR"
    );
  }

  const [pre] = await db
    .select({ venueId: marketplaceBookings.venueId })
    .from(marketplaceBookings)
    .where(eq(marketplaceBookings.id, params.bookingId));
  if (!pre) throw new AppError("Booking not found.", 404, "NOT_FOUND");

  await assertVenuePermission(db, actor, pre.venueId, "collections.record");

  return db.transaction(async (tx) => {
    const [b] = await tx
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, params.bookingId))
      .for("update");
    if (!b) throw new AppError("Booking not found.", 404, "NOT_FOUND");

    if (b.status !== "CHECKED_IN") {
      throw new AppError(
        `Booking must be CHECKED_IN before completion (current: ${b.status}).`,
        409,
        "INVALID_STATE_TRANSITION"
      );
    }

    const feeDeducted =
      b.reservationFeeStatus === "PAID" ? b.reservationFeePaise : 0;
    const expectedRemainingPaise = Math.max(0, b.totalPaise - feeDeducted);
    const variancePaise = params.actualCollectedPaise - expectedRemainingPaise;
    const trimmedReason = params.varianceReason?.trim() ?? "";

    if (variancePaise !== 0 && trimmedReason.length < 3) {
      throw new AppError(
        "A reason is required whenever the collected amount differs from the remaining booking balance.",
        422,
        "VARIANCE_REASON_REQUIRED"
      );
    }

    const [venue] = await tx
      .select()
      .from(venues)
      .where(eq(venues.id, b.venueId));
    const [owner] = await tx
      .select()
      .from(owners)
      .where(eq(owners.id, venue!.ownerId));

    const collectionStatus =
      variancePaise === 0 ? "COLLECTED" : "COLLECTED_VARIANCE";
    const actorType =
      actor.role === "SUPER_ADMIN"
        ? "SUPER_ADMIN"
        : actor.role === "OWNER"
          ? "OWNER"
          : actor.role === "MANAGER"
            ? "MANAGER"
            : "STAFF";

    const [updated] = await tx
      .update(marketplaceBookings)
      .set({
        status: "COMPLETED",
        completedAt: now,
        remainingDuePaise: expectedRemainingPaise,
        actualCollectedPaise: params.actualCollectedPaise,
        collectionStatus,
        collectionMethod: params.collectionMethod,
        varianceReason: variancePaise !== 0 ? trimmedReason : null,
        collectedByAdminId: actor.id,
        updatedAt: now,
      })
      .where(eq(marketplaceBookings.id, b.id))
      .returning();

    await tx.insert(financialLedger).values({
      bookingId: b.id,
      venueId: b.venueId,
      ownerId: venue!.ownerId,
      entryType: "COLLECTION_RECORDED",
      direction: "CREDIT",
      amountPaise: params.actualCollectedPaise,
      referenceId: b.bookingCode,
      reason:
        variancePaise !== 0
          ? `Collected with variance (${variancePaise} paise): ${trimmedReason}`
          : `Collected via ${params.collectionMethod}`,
      actorType,
      actorId: actor.id,
      createdAt: now,
    });

    // Approved Decision #1 (BR-01): 2% platform commission on TOTAL successfully
    // collected booking value (paid online reservation fee + venue collection),
    // rounded with Math.round. Refunds & disputes adjust separately without double counting.
    const totalCollectedPaise = feeDeducted + params.actualCollectedPaise;
    const rateBps = owner!.commissionRateBps ?? 200;
    const commissionPaise = computeCommissionPaise(
      totalCollectedPaise,
      rateBps
    );
    await tx.insert(commissionLedger).values({
      ownerId: owner!.id,
      venueId: b.venueId,
      bookingId: b.id,
      entryType: "ACCRUAL",
      rateBps,
      baseAmountPaise: totalCollectedPaise,
      amountPaise: commissionPaise,
      reason:
        feeDeducted > 0
          ? `Platform commission on total collected booking value (advance ${feeDeducted} + venue ${params.actualCollectedPaise} paise)`
          : "Platform commission on total collected booking value",
      actorType,
      actorId: actor.id,
      createdAt: now,
    });

    const [receipt] = await tx
      .insert(receipts)
      .values({
        bookingId: b.id,
        venueId: b.venueId,
        bookingCode: b.bookingCode,
        totalPaise: b.totalPaise,
        reservationFeePaise: feeDeducted,
        remainingDuePaise: expectedRemainingPaise,
        actualCollectedPaise: params.actualCollectedPaise,
        collectionMethod: params.collectionMethod,
        variancePaise,
        varianceReason: variancePaise !== 0 ? trimmedReason : null,
        customerAckStatus: "PENDING",
        issuedAt: now,
      })
      .returning();

    return {
      booking: updated!,
      receipt: receipt!,
      commissionPaise,
    };
  });
}

/**
 * Staff marks NO_SHOW past late-arrival grace period.
 * Paid reservation fee is forfeited per disclosed terms; free booking adds warning/restriction.
 */
export async function markBookingNoShow(
  db: AppDb,
  actor: AdminActor,
  params: { bookingId: string; now?: Date }
) {
  const now = params.now ?? new Date();
  const [pre] = await db
    .select({ venueId: marketplaceBookings.venueId })
    .from(marketplaceBookings)
    .where(eq(marketplaceBookings.id, params.bookingId));
  if (!pre) throw new AppError("Booking not found.", 404, "NOT_FOUND");

  await assertVenuePermission(db, actor, pre.venueId, "noshow.mark");

  return db.transaction(async (tx) => {
    const [b] = await tx
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, params.bookingId))
      .for("update");
    if (!b) throw new AppError("Booking not found.", 404, "NOT_FOUND");

    if (!["APPROVED", "ATTENDANCE_CONFIRMED"].includes(b.status)) {
      throw new AppError(
        `Cannot mark NO_SHOW for status ${b.status}.`,
        409,
        "INVALID_STATE_TRANSITION"
      );
    }

    const [venue] = await tx
      .select()
      .from(venues)
      .where(eq(venues.id, b.venueId));

    const graceEndMs =
      b.startAt.getTime() + (venue!.lateArrivalGraceMinutes ?? 15) * 60_000;
    if (now.getTime() < graceEndMs) {
      throw new AppError(
        `Cannot mark NO_SHOW before the ${venue!.lateArrivalGraceMinutes}-minute grace period ends.`,
        409,
        "INVALID_STATE_TRANSITION"
      );
    }

    await releaseBookingAllocations(tx, b.id);

    const hadPaidFee =
      b.reservationFeeStatus === "PAID" && b.reservationFeePaise > 0;
    let warningInfo = { warningCount: 0, restricted: false };

    if (hadPaidFee) {
      await tx.insert(financialLedger).values({
        bookingId: b.id,
        venueId: b.venueId,
        ownerId: venue!.ownerId,
        entryType: "FEE_FORFEITED",
        direction: "CREDIT",
        amountPaise: b.reservationFeePaise,
        referenceId: b.bookingCode,
        reason: "No-show past late-arrival grace period",
        actorType:
          actor.role === "SUPER_ADMIN"
            ? "SUPER_ADMIN"
            : actor.role === "OWNER"
              ? "OWNER"
              : actor.role === "MANAGER"
                ? "MANAGER"
                : "STAFF",
        actorId: actor.id,
        createdAt: now,
      });
    } else {
      warningInfo = await applyFreeBookingWarning(tx, b.customerId, now);
    }

    const [updated] = await tx
      .update(marketplaceBookings)
      .set({
        status: "NO_SHOW",
        noShowAt: now,
        reservationFeeStatus: hadPaidFee
          ? "FORFEITED"
          : b.reservationFeeStatus,
        collectionStatus: "NOT_DUE",
        updatedAt: now,
      })
      .where(eq(marketplaceBookings.id, b.id))
      .returning();

    return { booking: updated!, warningInfo };
  });
}
