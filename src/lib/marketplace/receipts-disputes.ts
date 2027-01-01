import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  auditLogs,
  commissionLedger,
  disputes,
  financialLedger,
  marketplaceBookings,
  owners,
  receipts,
  reviews,
  venues,
} from "@/db/schema";
import { AppError } from "@/lib/http";
import {
  assertCustomerOwnsBooking,
  assertOwnerFinancialAccess,
  assertSuperAdmin,
  type AdminActor,
} from "./permissions";

/**
 * Customer taps "Everything correct" on a digital receipt.
 */
export async function acknowledgeReceipt(
  db: AppDb,
  params: { customerId: string; bookingId: string; now?: Date }
) {
  const now = params.now ?? new Date();
  await assertCustomerOwnsBooking(db, params.customerId, params.bookingId);

  const [receipt] = await db
    .select()
    .from(receipts)
    .where(eq(receipts.bookingId, params.bookingId));
  if (!receipt) {
    throw new AppError("Digital receipt not found for this booking.", 404, "NOT_FOUND");
  }
  if (receipt.customerAckStatus === "DISPUTED") {
    throw new AppError(
      "Cannot acknowledge a receipt that already has an open dispute.",
      409,
      "INVALID_STATE_TRANSITION"
    );
  }
  if (receipt.customerAckStatus === "ACKNOWLEDGED") {
    return receipt; // Idempotent
  }

  const [updated] = await db
    .update(receipts)
    .set({ customerAckStatus: "ACKNOWLEDGED", acknowledgedAt: now })
    .where(eq(receipts.id, receipt.id))
    .returning();

  return updated!;
}

/**
 * Lists disputes belonging to the customer's own booking (newest first).
 * Never exposes internal owner/admin IDs or ledger adjustment amounts.
 */
export async function listBookingDisputesForCustomer(
  db: AppDb,
  params: { customerId: string; bookingId: string }
) {
  await assertCustomerOwnsBooking(db, params.customerId, params.bookingId);
  return db
    .select({
      id: disputes.id,
      bookingId: disputes.bookingId,
      category: disputes.category,
      description: disputes.description,
      status: disputes.status,
      resolutionNote: disputes.resolutionNote,
      resolvedAt: disputes.resolvedAt,
      createdAt: disputes.createdAt,
      updatedAt: disputes.updatedAt,
    })
    .from(disputes)
    .where(eq(disputes.bookingId, params.bookingId))
    .orderBy(desc(disputes.createdAt))
    .limit(20);
}

/**
 * Customer taps "Report a problem" on a digital receipt / completed booking.
 * - Rejects ineligible pre-payment / failed bookings.
 * - Rejects duplicate concurrent OPEN / UNDER_REVIEW disputes on the same booking.
 * - Creates a formal dispute case.
 * - Flags booking collectionStatus = DISPUTED & disputeStatus = OPEN.
 * - Writes an immutable audit_logs entry.
 * - Returns recipient metadata so notification layer can alert Owner & Super Admin.
 */
export async function openDispute(
  db: AppDb,
  params: {
    customerId: string;
    bookingId: string;
    category: "AMOUNT_MISMATCH" | "RECEIPT_ERROR" | "REFUND_ISSUE" | "OTHER";
    description: string;
    now?: Date;
  }
) {
  const now = params.now ?? new Date();
  const description = params.description.trim();
  if (description.length < 10) {
    throw new AppError(
      "Please provide at least 10 characters describing the issue.",
      400,
      "VALIDATION_ERROR"
    );
  }

  await assertCustomerOwnsBooking(db, params.customerId, params.bookingId);

  return db.transaction(async (tx) => {
    const [booking] = await tx
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, params.bookingId))
      .for("update");
    if (!booking) throw new AppError("Booking not found.", 404, "NOT_FOUND");

    if (
      booking.status === "PENDING_PAYMENT" ||
      booking.status === "PAYMENT_FAILED"
    ) {
      throw new AppError(
        "Disputes cannot be opened before payment capture or booking submission.",
        409,
        "INVALID_STATE_TRANSITION"
      );
    }

    const [existingOpen] = await tx
      .select({ id: disputes.id })
      .from(disputes)
      .where(
        and(
          eq(disputes.bookingId, booking.id),
          inArray(disputes.status, ["OPEN", "UNDER_REVIEW"])
        )
      )
      .limit(1);
    if (existingOpen) {
      throw new AppError(
        "An active dispute is already open for this booking.",
        409,
        "DISPUTE_ALREADY_OPEN"
      );
    }

    const [venue] = await tx
      .select({ id: venues.id, ownerId: venues.ownerId })
      .from(venues)
      .where(eq(venues.id, booking.venueId));

    const [dispute] = await tx
      .insert(disputes)
      .values({
        bookingId: booking.id,
        venueId: booking.venueId,
        ownerId: venue!.ownerId,
        customerId: params.customerId,
        category: params.category,
        description,
        status: "OPEN",
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await tx
      .update(marketplaceBookings)
      .set({
        collectionStatus: "DISPUTED",
        disputeStatus: "OPEN",
        updatedAt: now,
      })
      .where(eq(marketplaceBookings.id, booking.id));

    await tx
      .update(receipts)
      .set({ customerAckStatus: "DISPUTED" })
      .where(eq(receipts.bookingId, booking.id));

    await tx.insert(auditLogs).values({
      actorType: "USER",
      actorId: params.customerId,
      actorLabel: booking.customerName,
      action: "DISPUTE_OPENED",
      entityType: "DISPUTE",
      entityId: dispute!.id,
      afterJson: {
        bookingId: booking.id,
        bookingCode: booking.bookingCode,
        category: params.category,
      },
      createdAt: now,
    });

    return {
      dispute: dispute!,
      notifyOwnerId: venue!.ownerId,
      notifySuperAdmin: true,
    };
  });
}

/**
 * Only Bookyourplace Super Admin resolves disputes.
 * Supports optional financial & commission adjustment entries with immutable audit trail.
 */
export async function resolveDispute(
  db: AppDb,
  actor: AdminActor,
  params: {
    disputeId: string;
    outcome: "RESOLVED_NO_ADJUSTMENT" | "RESOLVED_ADJUSTED";
    resolutionNote: string;
    financialAdjustmentPaise?: number; // e.g. refund/credit adjustment amount (> 0)
    commissionAdjustmentPaise?: number; // signed delta (negative lowers owner owed balance)
    now?: Date;
  }
) {
  assertSuperAdmin(actor);
  const now = params.now ?? new Date();
  const note = params.resolutionNote.trim();
  if (note.length < 5) {
    throw new AppError(
      "Resolution note is required (minimum 5 characters).",
      400,
      "VALIDATION_ERROR"
    );
  }

  return db.transaction(async (tx) => {
    const [dispute] = await tx
      .select()
      .from(disputes)
      .where(eq(disputes.id, params.disputeId))
      .for("update");
    if (!dispute) throw new AppError("Dispute not found.", 404, "NOT_FOUND");
    if (
      dispute.status === "RESOLVED_NO_ADJUSTMENT" ||
      dispute.status === "RESOLVED_ADJUSTED"
    ) {
      throw new AppError("Dispute is already resolved.", 409, "INVALID_STATE_TRANSITION");
    }

    const beforeStatus = dispute.status;

    if (
      params.outcome === "RESOLVED_ADJUSTED" &&
      params.financialAdjustmentPaise &&
      params.financialAdjustmentPaise !== 0
    ) {
      await tx.insert(financialLedger).values({
        bookingId: dispute.bookingId,
        venueId: dispute.venueId,
        ownerId: dispute.ownerId,
        entryType: "DISPUTE_ADJUSTMENT",
        direction: params.financialAdjustmentPaise > 0 ? "DEBIT" : "CREDIT",
        amountPaise: Math.abs(params.financialAdjustmentPaise),
        referenceId: dispute.id,
        reason: note,
        actorType: "SUPER_ADMIN",
        actorId: actor.id,
        createdAt: now,
      });
    }

    if (
      params.outcome === "RESOLVED_ADJUSTED" &&
      params.commissionAdjustmentPaise &&
      params.commissionAdjustmentPaise !== 0
    ) {
      await tx.insert(commissionLedger).values({
        ownerId: dispute.ownerId,
        venueId: dispute.venueId,
        bookingId: dispute.bookingId,
        entryType: "DISPUTE_ADJUSTMENT",
        rateBps: 0,
        baseAmountPaise: 0,
        amountPaise: params.commissionAdjustmentPaise,
        reason: note,
        actorType: "SUPER_ADMIN",
        actorId: actor.id,
        createdAt: now,
      });
    }

    const [updated] = await tx
      .update(disputes)
      .set({
        status: params.outcome,
        resolutionNote: note,
        resolvedBySuperAdminId: actor.id,
        resolvedAt: now,
        updatedAt: now,
      })
      .where(eq(disputes.id, dispute.id))
      .returning();

    await tx
      .update(marketplaceBookings)
      .set({
        collectionStatus: "RESOLVED",
        disputeStatus: params.outcome,
        updatedAt: now,
      })
      .where(eq(marketplaceBookings.id, dispute.bookingId));

    await tx.insert(auditLogs).values({
      actorType: "ADMIN",
      actorId: actor.id,
      actorLabel: "SUPER_ADMIN",
      action: "DISPUTE_RESOLVED",
      entityType: "DISPUTE",
      entityId: dispute.id,
      beforeJson: { status: beforeStatus },
      afterJson: {
        status: params.outcome,
        resolutionNote: note,
        financialAdjustmentPaise: params.financialAdjustmentPaise ?? 0,
        commissionAdjustmentPaise: params.commissionAdjustmentPaise ?? 0,
      },
      createdAt: now,
    });

    return updated!;
  });
}

/**
 * Computes an Owner's running commission balance directly from the append-only ledger.
 * Strictly owner-scoped (or Super Admin).
 */
export async function getOwnerCommissionBalance(
  db: AppDb,
  actor: AdminActor,
  ownerId: string
): Promise<{
  ownerId: string;
  accruedPaise: number;
  adjustmentsPaise: number;
  settledPaise: number;
  balanceDuePaise: number;
}> {
  await assertOwnerFinancialAccess(db, actor, ownerId);

  const entries = await db
    .select()
    .from(commissionLedger)
    .where(eq(commissionLedger.ownerId, ownerId));

  let accruedPaise = 0;
  let adjustmentsPaise = 0;
  let settledPaise = 0;

  for (const e of entries) {
    switch (e.entryType) {
      case "ACCRUAL":
        accruedPaise += e.amountPaise;
        break;
      case "CANCELLATION_ADJUSTMENT":
      case "DISPUTE_ADJUSTMENT":
        adjustmentsPaise += e.amountPaise;
        break;
      case "SETTLEMENT_RECEIVED":
        settledPaise += Math.abs(e.amountPaise);
        break;
    }
  }

  return {
    ownerId,
    accruedPaise,
    adjustmentsPaise,
    settledPaise,
    balanceDuePaise: accruedPaise + adjustmentsPaise - settledPaise,
  };
}

/**
 * Super Admin records a periodic commission settlement received from an Owner.
 * Never assumes automatic deduction from customer payments.
 */
export async function recordOwnerCommissionSettlement(
  db: AppDb,
  actor: AdminActor,
  params: {
    ownerId: string;
    amountPaise: number;
    referenceNote: string;
    now?: Date;
  }
) {
  assertSuperAdmin(actor);
  if (!Number.isInteger(params.amountPaise) || params.amountPaise <= 0) {
    throw new AppError(
      "Settlement amount must be a positive integer in paise.",
      400,
      "VALIDATION_ERROR"
    );
  }
  const [owner] = await db
    .select({ id: owners.id })
    .from(owners)
    .where(eq(owners.id, params.ownerId));
  if (!owner) throw new AppError("Owner not found.", 404, "NOT_FOUND");

  const now = params.now ?? new Date();
  return db.transaction(async (tx) => {
    const [entry] = await tx
      .insert(commissionLedger)
      .values({
        ownerId: params.ownerId,
        entryType: "SETTLEMENT_RECEIVED",
        rateBps: 0,
        baseAmountPaise: 0,
        amountPaise: params.amountPaise,
        reason: params.referenceNote.trim(),
        actorType: "SUPER_ADMIN",
        actorId: actor.id,
        createdAt: now,
      })
      .returning();

    await tx.insert(auditLogs).values({
      actorType: "ADMIN",
      actorId: actor.id,
      actorLabel: "SUPER_ADMIN",
      action: "COMMISSION_SETTLEMENT_RECORDED",
      entityType: "OWNER",
      entityId: params.ownerId,
      afterJson: { amountPaise: params.amountPaise, note: params.referenceNote },
      createdAt: now,
    });

    return entry!;
  });
}

/**
 * Verified reviews ONLY: requires booking COMPLETED + recorded payment.
 * Atomically recalculates venue ratingAvg & ratingCount.
 */
export async function submitVerifiedReview(
  db: AppDb,
  params: {
    customerId: string;
    bookingId: string;
    rating: number;
    comment?: string;
    now?: Date;
  }
) {
  const now = params.now ?? new Date();
  if (!Number.isInteger(params.rating) || params.rating < 1 || params.rating > 5) {
    throw new AppError("Rating must be an integer between 1 and 5.", 400, "VALIDATION_ERROR");
  }

  await assertCustomerOwnsBooking(db, params.customerId, params.bookingId);

  return db.transaction(async (tx) => {
    const [booking] = await tx
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, params.bookingId));
    if (!booking) throw new AppError("Booking not found.", 404, "NOT_FOUND");

    const paidStatuses = ["COLLECTED", "COLLECTED_VARIANCE", "RESOLVED"];
    if (
      booking.status !== "COMPLETED" ||
      !paidStatuses.includes(booking.collectionStatus)
    ) {
      throw new AppError(
        "Reviews can only be submitted after a completed and paid booking.",
        409,
        "REVIEW_NOT_ELIGIBLE"
      );
    }

    const [existing] = await tx
      .select({ id: reviews.id })
      .from(reviews)
      .where(eq(reviews.bookingId, booking.id));
    if (existing) {
      throw new AppError(
        "You have already submitted a review for this booking.",
        409,
        "REVIEW_NOT_ELIGIBLE"
      );
    }

    const [review] = await tx
      .insert(reviews)
      .values({
        bookingId: booking.id,
        venueId: booking.venueId,
        customerId: params.customerId,
        rating: params.rating,
        comment: (params.comment ?? "").trim().slice(0, 1000),
        createdAt: now,
      })
      .returning();

    const [agg] = await tx
      .select({
        avg: sql<string>`ROUND(AVG(${reviews.rating})::numeric, 2)::text`,
        cnt: sql<number>`COUNT(*)::int`,
      })
      .from(reviews)
      .where(and(eq(reviews.venueId, booking.venueId)));

    await tx
      .update(venues)
      .set({
        ratingAvg: agg?.avg ?? "0.00",
        ratingCount: agg?.cnt ?? 0,
        updatedAt: now,
      })
      .where(eq(venues.id, booking.venueId));

    return review!;
  });
}
