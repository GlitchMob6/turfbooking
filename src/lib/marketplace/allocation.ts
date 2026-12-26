import { and, eq, gt, inArray, lt } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  marketplaceBookings,
  packageResources,
  packages,
  resourceAllocations,
  resources,
} from "@/db/schema";
import { AppError } from "@/lib/http";

export type DbTx = Parameters<Parameters<AppDb["transaction"]>[0]>[0];

function isPgExclusionViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; cause?: { code?: string } };
  return e.code === "23P01" || e.cause?.code === "23P01";
}

/**
 * Resolves a package into the exact sorted list of active underlying physical resource IDs
 * belonging to the same venue. Prevents cross-venue or empty package allocations.
 */
export async function expandPackageToResourceIds(
  tx: DbTx | AppDb,
  venueId: string,
  packageId: string
): Promise<string[]> {
  const [pkg] = await tx
    .select({
      id: packages.id,
      venueId: packages.venueId,
      isActive: packages.isActive,
      isWholeVenue: packages.isWholeVenue,
    })
    .from(packages)
    .where(and(eq(packages.id, packageId), eq(packages.venueId, venueId)));

  if (!pkg || !pkg.isActive) {
    throw new AppError("Selected package is unavailable at this venue.", 404, "NOT_FOUND");
  }

  let resourceIds: string[] = [];

  if (pkg.isWholeVenue) {
    const venueResources = await tx
      .select({ id: resources.id })
      .from(resources)
      .where(and(eq(resources.venueId, venueId), eq(resources.isActive, true)));
    resourceIds = venueResources.map((r) => r.id);
  } else {
    const mapped = await tx
      .select({
        resourceId: packageResources.resourceId,
        resourceVenueId: resources.venueId,
        resourceActive: resources.isActive,
      })
      .from(packageResources)
      .innerJoin(resources, eq(packageResources.resourceId, resources.id))
      .where(eq(packageResources.packageId, packageId));

    for (const row of mapped) {
      if (row.resourceVenueId !== venueId) {
        throw new AppError(
          "Package contains a resource from another venue.",
          400,
          "VALIDATION_ERROR"
        );
      }
      if (!row.resourceActive) {
        throw new AppError(
          "One or more resources in this package are currently inactive.",
          409,
          "RESOURCE_CONFLICT"
        );
      }
    }
    resourceIds = mapped.map((m) => m.resourceId);
  }

  const uniqueSorted = Array.from(new Set(resourceIds)).sort();
  if (uniqueSorted.length === 0) {
    throw new AppError(
      "Package has no active physical resources configured.",
      400,
      "VALIDATION_ERROR"
    );
  }
  return uniqueSorted;
}

/**
 * Atomically locks all underlying physical resources (sorted by ID to avoid deadlocks),
 * verifies zero overlapping active allocations, and inserts resource_allocations rows.
 *
 * Works across BOTH:
 * - PostgreSQL (row locks + btree_gist EXCLUDE constraint -> 23P01 mapped to 409)
 * - Local PGlite (deterministic sorted FOR UPDATE row lock + overlap check inside tx)
 */
export async function lockAndAllocatePackageResources(
  tx: DbTx,
  params: {
    bookingId: string;
    venueId: string;
    packageId: string;
    startAt: Date;
    endAt: Date;
  }
): Promise<string[]> {
  if (params.endAt.getTime() <= params.startAt.getTime()) {
    throw new AppError("End time must be after start time.", 400, "VALIDATION_ERROR");
  }

  const resourceIds = await expandPackageToResourceIds(
    tx,
    params.venueId,
    params.packageId
  );

  // Lock physical resource rows in deterministic UUID order to prevent deadlocks
  // and serialize concurrent package/resource checks even when btree_gist is absent (PGlite).
  await tx
    .select({ id: resources.id })
    .from(resources)
    .where(inArray(resources.id, resourceIds))
    .orderBy(resources.id)
    .for("update");

  const conflicts = await tx
    .select({
      id: resourceAllocations.id,
      resourceId: resourceAllocations.resourceId,
      bookingId: resourceAllocations.bookingId,
    })
    .from(resourceAllocations)
    .where(
      and(
        inArray(resourceAllocations.resourceId, resourceIds),
        eq(resourceAllocations.isActive, true),
        lt(resourceAllocations.startAt, params.endAt),
        gt(resourceAllocations.endAt, params.startAt)
      )
    )
    .limit(1);

  if (conflicts.length > 0) {
    throw new AppError(
      "One or more physical resources in this package overlap an existing booking or hold.",
      409,
      "RESOURCE_CONFLICT"
    );
  }

  try {
    await tx.insert(resourceAllocations).values(
      resourceIds.map((resourceId) => ({
        bookingId: params.bookingId,
        venueId: params.venueId,
        resourceId,
        startAt: params.startAt,
        endAt: params.endAt,
        isActive: true,
      }))
    );
  } catch (err) {
    if (isPgExclusionViolation(err)) {
      throw new AppError(
        "One or more physical resources in this package were just reserved.",
        409,
        "RESOURCE_CONFLICT"
      );
    }
    throw err;
  }

  return resourceIds;
}

/**
 * Releases every physical resource allocation tied to a booking
 * (used when rejecting, expiring pending approval, or cancelling).
 */
export async function releaseBookingAllocations(
  tx: DbTx | AppDb,
  bookingId: string
): Promise<number> {
  const updated = await tx
    .update(resourceAllocations)
    .set({ isActive: false })
    .where(
      and(
        eq(resourceAllocations.bookingId, bookingId),
        eq(resourceAllocations.isActive, true)
      )
    )
    .returning({ id: resourceAllocations.id });

  return updated.length;
}

/**
 * Convenience helper for Phase 1 atomic reservation creation (testing & service layer).
 * Always places requests into PENDING_APPROVAL (or PENDING_PAYMENT if fee checkout required).
 * Never auto-confirms a booking.
 */
export async function createPendingBookingWithAllocations(
  db: AppDb,
  params: {
    bookingCode: string;
    venueId: string;
    packageId: string;
    customerId: string;
    customerName: string;
    customerPhone: string;
    venueTimezone: string;
    businessDate: string;
    startAt: Date;
    endAt: Date;
    totalPaise: number;
    approvalDeadlineMinutes?: number;
    requiresPaymentFirst?: boolean;
    idempotencyKey?: string;
    notes?: string;
  }
): Promise<{ bookingId: string; resourceIds: string[]; status: "PENDING_PAYMENT" | "PENDING_APPROVAL" }> {
  const durationMinutes = Math.round(
    (params.endAt.getTime() - params.startAt.getTime()) / 60000
  );
  const approvalMinutes = params.approvalDeadlineMinutes ?? 15;
  const status = params.requiresPaymentFirst ? "PENDING_PAYMENT" : "PENDING_APPROVAL";
  const now = new Date();
  const leadMinutes = (params.startAt.getTime() - now.getTime()) / 60000;
  // Bookings made within 60 minutes skip attendance reminders, NEVER manual approval.
  const skipAttendanceReminders = leadMinutes < 60;

  return db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(marketplaceBookings)
      .values({
        bookingCode: params.bookingCode,
        venueId: params.venueId,
        packageId: params.packageId,
        customerId: params.customerId,
        source: "ONLINE",
        customerName: params.customerName,
        customerPhone: params.customerPhone,
        venueTimezone: params.venueTimezone,
        businessDate: params.businessDate,
        startAt: params.startAt,
        endAt: params.endAt,
        durationMinutes,
        status,
        approvalDeadlineAt:
          status === "PENDING_APPROVAL"
            ? new Date(now.getTime() + approvalMinutes * 60_000)
            : null,
        skipAttendanceReminders,
        totalPaise: params.totalPaise,
        remainingDuePaise: params.totalPaise,
        collectionStatus: "DUE",
        idempotencyKey: params.idempotencyKey ?? null,
        notes: params.notes ?? null,
      })
      .returning({ id: marketplaceBookings.id });

    const bookingId = inserted!.id;
    const resourceIds = await lockAndAllocatePackageResources(tx, {
      bookingId,
      venueId: params.venueId,
      packageId: params.packageId,
      startAt: params.startAt,
      endAt: params.endAt,
    });

    return { bookingId, resourceIds, status };
  });
}
