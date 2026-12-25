import { and, asc, eq, gt, inArray, lt, lte, ne, sql } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  bookings,
  groundAllocations,
  grounds,
  payments,
  pricingRules,
  turfs,
  type BookingScope,
  type PaymentMethod,
  type PaymentStatus,
} from "@/db/schema";
import { AppError } from "./http";
import { APP_CONFIG } from "./config";
import {
  buildBusinessDaySlots,
  businessOffsetToDate,
  dateToBusinessOffset,
  getBookableDates,
  isDateInBookingWindow,
  isWeekendBusinessDate,
  validateSlotBounds,
} from "./time";
import { computeBookingQuote, findRuleForOffset } from "./pricing";
import { getSystemSettings } from "./settings";
import { generateBookingCode } from "./utils";
import {
  availabilityCacheKey,
  cacheGet,
  cacheSet,
  invalidateAvailability,
} from "./cache";
import { writeAuditLog } from "./audit";
import { createRazorpayOrder } from "./razorpay";

export type SlotState = "AVAILABLE" | "BOOKED" | "HOLD" | "BLOCKED" | "PAST";

export interface AvailabilityPayload {
  businessDate: string;
  dayType: "WEEKDAY" | "WEEKEND";
  bookableDates: ReturnType<typeof getBookableDates>;
  settings: {
    brandName: string;
    supportPhone: string;
    payAtTurfEnabled: boolean;
    maxUnpaidBookingsPerUser: number;
    holdDurationMinutes: number;
    cancelCutoffHours: number;
    minBookingMinutes: number;
    slotStepMinutes: number;
    openLabel: string;
    closeLabel: string;
  };
  slotsMeta: Array<{
    offsetMinutes: number;
    startAtIso: string;
    endAtIso: string;
    startLabel: string;
    endLabel: string;
    isNextDay: boolean;
    isPast: boolean;
  }>;
  turfs: Array<{
    id: string;
    code: string;
    name: string;
    description: string;
    surfaceType: string;
    dimensions: string;
    amenities: string[];
    fullTurfMultiplier: number;
    slotRates: Array<{
      offsetMinutes: number;
      ratePerHourPaise: number;
      halfHourPaise: number;
      label: string;
      isPeak: boolean;
    }>;
    grounds: Array<{
      id: string;
      code: string;
      name: string;
      slotStatuses: SlotState[];
    }>;
    fullTurfStatuses: SlotState[];
  }>;
  generatedAt: string;
}

/**
 * Deactivates expired HOLD allocations and marks parent bookings EXPIRED.
 * Safe to invoke from cron, opportunistic booking writes, and availability reads.
 */
export async function expireOverdueHolds(db: AppDb): Promise<{
  expiredCount: number;
  affectedDates: string[];
}> {
  const now = new Date();
  const expiredRows = await db
    .update(bookings)
    .set({ status: "EXPIRED", updatedAt: now })
    .where(and(eq(bookings.status, "HOLD"), lte(bookings.holdExpiresAt, now)))
    .returning({ id: bookings.id, businessDate: bookings.businessDate });

  if (expiredRows.length === 0) {
    return { expiredCount: 0, affectedDates: [] };
  }

  const ids = expiredRows.map((r) => r.id);
  await db
    .update(groundAllocations)
    .set({ isActive: false })
    .where(inArray(groundAllocations.bookingId, ids));

  const affectedDates = Array.from(new Set(expiredRows.map((r) => r.businessDate)));
  await Promise.all(affectedDates.map((d) => invalidateAvailability(d)));

  return { expiredCount: expiredRows.length, affectedDates };
}

const inFlightAvailability = new Map<string, Promise<AvailabilityPayload>>();

/**
 * Builds cached availability payload for a business date across all 3 turfs & 6 grounds.
 * Uses in-flight promise coalescing to prevent cache stampedes under 1,000+ concurrent users.
 */
export async function getAvailabilityForDate(
  db: AppDb,
  businessDate: string,
  options?: { bypassCache?: boolean; now?: Date }
): Promise<AvailabilityPayload> {
  const cacheKey = availabilityCacheKey(businessDate);
  if (!options?.bypassCache) {
    const cached = await cacheGet<AvailabilityPayload>(cacheKey);
    if (cached) return cached;

    const existingFlight = inFlightAvailability.get(cacheKey);
    if (existingFlight) return existingFlight;
  }

  const computePromise = (async (): Promise<AvailabilityPayload> => {
    await expireOverdueHolds(db);

  const now = options?.now ?? new Date();
  const settings = await getSystemSettings(db);
  const bookableDates = getBookableDates(now, settings.booking_days_ahead);
  const dayType = isWeekendBusinessDate(businessDate) ? "WEEKEND" : "WEEKDAY";

  const dayStart = businessOffsetToDate(businessDate, 0);
  const dayEnd = businessOffsetToDate(businessDate, APP_CONFIG.totalOperatingMinutes);
  const rawSlots = buildBusinessDaySlots(businessDate);

  const [turfRows, groundRows, ruleRows, allocRows] = await Promise.all([
    db
      .select()
      .from(turfs)
      .where(eq(turfs.isActive, true))
      .orderBy(asc(turfs.sortOrder)),
    db
      .select()
      .from(grounds)
      .where(eq(grounds.isActive, true))
      .orderBy(asc(grounds.sortOrder)),
    db.select().from(pricingRules).where(eq(pricingRules.isActive, true)),
    db
      .select({
        groundId: groundAllocations.groundId,
        startAt: groundAllocations.startAt,
        endAt: groundAllocations.endAt,
        status: bookings.status,
        source: bookings.source,
      })
      .from(groundAllocations)
      .innerJoin(bookings, eq(groundAllocations.bookingId, bookings.id))
      .where(
        and(
          eq(groundAllocations.isActive, true),
          lt(groundAllocations.startAt, dayEnd),
          gt(groundAllocations.endAt, dayStart)
        )
      ),
  ]);

  const allocsByGround = new Map<
    string,
    Array<{ startMs: number; endMs: number; state: SlotState }>
  >();

  for (const alloc of allocRows) {
    const state: SlotState =
      alloc.source === "BLOCK"
        ? "BLOCKED"
        : alloc.status === "HOLD"
          ? "HOLD"
          : "BOOKED";
    const list = allocsByGround.get(alloc.groundId) ?? [];
    list.push({
      startMs: alloc.startAt.getTime(),
      endMs: alloc.endAt.getTime(),
      state,
    });
    allocsByGround.set(alloc.groundId, list);
  }

  const slotsMeta = rawSlots.map((s) => ({
    ...s,
    isPast: new Date(s.startAtIso).getTime() <= now.getTime(),
  }));

  const payload: AvailabilityPayload = {
    businessDate,
    dayType,
    bookableDates,
    settings: {
      brandName: settings.brand_name,
      supportPhone: settings.support_phone,
      payAtTurfEnabled: settings.pay_at_turf_enabled,
      maxUnpaidBookingsPerUser: settings.max_unpaid_bookings_per_user,
      holdDurationMinutes: settings.hold_duration_minutes,
      cancelCutoffHours: settings.cancel_cutoff_hours,
      minBookingMinutes: APP_CONFIG.minBookingMinutes,
      slotStepMinutes: APP_CONFIG.slotStepMinutes,
      openLabel: "05:30 AM",
      closeLabel: "01:30 AM",
    },
    slotsMeta,
    turfs: turfRows.map((turf) => {
      const turfRules = ruleRows.filter((r) => r.turfId === turf.id);
      const turfGrounds = groundRows.filter((g) => g.turfId === turf.id);

      const slotRates = rawSlots.map((s) => {
        const rule = findRuleForOffset(turfRules, dayType, s.offsetMinutes);
        const ratePerHourPaise = rule?.ratePerHourPaise ?? 0;
        return {
          offsetMinutes: s.offsetMinutes,
          ratePerHourPaise,
          halfHourPaise: Math.round(ratePerHourPaise / 2),
          label: rule?.label ?? "Standard",
          isPeak: rule?.isPeak ?? false,
        };
      });

      const groundsWithStatus = turfGrounds.map((ground) => {
        const gAllocs = allocsByGround.get(ground.id) ?? [];
        const slotStatuses: SlotState[] = slotsMeta.map((s) => {
          if (s.isPast) return "PAST";
          const sStart = new Date(s.startAtIso).getTime();
          const sEnd = new Date(s.endAtIso).getTime();
          const hit = gAllocs.find((a) => a.startMs < sEnd && a.endMs > sStart);
          return hit ? hit.state : "AVAILABLE";
        });
        return {
          id: ground.id,
          code: ground.code,
          name: ground.name,
          slotStatuses,
        };
      });

      const fullTurfStatuses: SlotState[] = slotsMeta.map((s, idx) => {
        if (s.isPast) return "PAST";
        const statuses = groundsWithStatus.map((g) => g.slotStatuses[idx]!);
        if (statuses.includes("BLOCKED")) return "BLOCKED";
        if (statuses.includes("BOOKED")) return "BOOKED";
        if (statuses.includes("HOLD")) return "HOLD";
        return "AVAILABLE";
      });

      return {
        id: turf.id,
        code: turf.code,
        name: turf.name,
        description: turf.description,
        surfaceType: turf.surfaceType,
        dimensions: turf.dimensions,
        amenities: turf.amenities,
        fullTurfMultiplier: Number(turf.fullTurfMultiplier),
        slotRates,
        grounds: groundsWithStatus,
        fullTurfStatuses,
      };
    }),
    generatedAt: now.toISOString(),
  };

    // Short 3-second TTL absorbs 1,000+ concurrent availability polls cleanly
    await cacheSet(cacheKey, payload, 3);
    return payload;
  })();

  if (!options?.bypassCache) {
    inFlightAvailability.set(cacheKey, computePromise);
  }
  try {
    return await computePromise;
  } finally {
    inFlightAvailability.delete(cacheKey);
  }
}

function isPgExclusionViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: string; cause?: { code?: string } }).code;
  const causeCode = (err as { cause?: { code?: string } }).cause?.code;
  return code === "23P01" || causeCode === "23P01";
}

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: string; cause?: { code?: string } }).code;
  const causeCode = (err as { cause?: { code?: string } }).cause?.code;
  return code === "23505" || causeCode === "23505";
}

/**
 * Resolves target ground IDs (1 ground for GROUND scope, all 2 grounds for FULL_TURF).
 */
async function resolveTargetGroundIds(
  tx: AppDb,
  turfId: string,
  scope: BookingScope,
  groundId?: string | null
): Promise<string[]> {
  const turfGrounds = await tx
    .select()
    .from(grounds)
    .where(and(eq(grounds.turfId, turfId), eq(grounds.isActive, true)))
    .orderBy(asc(grounds.id)); // Sorted order prevents lock-order deadlocks!

  if (turfGrounds.length === 0) {
    throw new AppError("Turf has no active grounds configured.", 404, "GROUND_NOT_FOUND");
  }

  if (scope === "FULL_TURF") {
    return turfGrounds.map((g) => g.id);
  }

  if (!groundId) {
    throw new AppError("Please select a ground.", 400, "GROUND_REQUIRED");
  }
  const match = turfGrounds.find((g) => g.id === groundId);
  if (!match) {
    throw new AppError("Selected ground does not belong to this turf.", 400, "INVALID_GROUND");
  }
  return [match.id];
}

export async function createOnlineBooking(
  db: AppDb,
  params: {
    userId: string;
    userPhone: string;
    userName: string;
    turfId: string;
    scope: BookingScope;
    groundId?: string | null;
    businessDate: string;
    startAt: Date;
    endAt: Date;
    paymentMethod: "RAZORPAY" | "PAY_AT_TURF";
    idempotencyKey?: string;
    notes?: string;
    ip?: string;
  }
) {
  // Check idempotency key first before starting write work
  if (params.idempotencyKey) {
    const [existing] = await db
      .select()
      .from(bookings)
      .where(eq(bookings.idempotencyKey, params.idempotencyKey));
    if (existing && existing.userId === params.userId) {
      const [payment] = await db
        .select()
        .from(payments)
        .where(eq(payments.bookingId, existing.id));
      return { booking: existing, payment: payment ?? null, deduplicated: true };
    }
  }

  const now = new Date();
  const settings = await getSystemSettings(db);

  if (params.paymentMethod === "PAY_AT_TURF" && !settings.pay_at_turf_enabled) {
    throw new AppError(
      "Pay-at-Turf is currently disabled. Please pay online via Razorpay.",
      400,
      "PAY_AT_TURF_DISABLED"
    );
  }

  if (!isDateInBookingWindow(params.businessDate, now, settings.booking_days_ahead)) {
    throw new AppError(
      `Bookings are open for the next ${settings.booking_days_ahead + 1} days only.`,
      400,
      "OUTSIDE_BOOKING_WINDOW"
    );
  }

  const bounds = validateSlotBounds(params.businessDate, params.startAt, params.endAt, now);
  if (!bounds.ok) {
    throw new AppError(bounds.error, 400, "INVALID_SLOT");
  }

  await expireOverdueHolds(db);

  let createdBooking: typeof bookings.$inferSelect;
  try {
    createdBooking = await db.transaction(async (tx) => {
      // Lock user row to serialize Pay-at-Turf unpaid quota checks
      await tx.execute(
        sql`SELECT id FROM users WHERE id = ${params.userId} FOR UPDATE`
      );

      if (params.paymentMethod === "PAY_AT_TURF") {
        const activeUnpaid = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(bookings)
          .where(
            and(
              eq(bookings.userId, params.userId),
              inArray(bookings.status, ["HOLD", "CONFIRMED"]),
              eq(bookings.paymentStatus, "UNPAID"),
              gt(bookings.endAt, now)
            )
          );
        const currentCount = Number(activeUnpaid[0]?.count ?? 0);
        if (currentCount >= settings.max_unpaid_bookings_per_user) {
          throw new AppError(
            `You already have ${currentCount} active unpaid Pay-at-Turf booking(s). Maximum allowed is ${settings.max_unpaid_bookings_per_user}. Please pay online or complete/cancel an existing booking.`,
            429,
            "UNPAID_QUOTA_EXCEEDED"
          );
        }
      }

      const [turf] = await tx
        .select()
        .from(turfs)
        .where(and(eq(turfs.id, params.turfId), eq(turfs.isActive, true)));
      if (!turf) {
        throw new AppError("Turf not found.", 404, "TURF_NOT_FOUND");
      }

      const targetGroundIds = await resolveTargetGroundIds(
        tx as unknown as AppDb,
        params.turfId,
        params.scope,
        params.groundId
      );

      // Lock ground rows in deterministic sorted order to prevent deadlocks and double-booking
      // even in engines without btree_gist (belt-and-suspenders alongside btree_gist constraint).
      for (const gid of targetGroundIds) {
        await tx.execute(sql`SELECT id FROM grounds WHERE id = ${gid} FOR UPDATE`);
      }

      // Check for overlapping active allocations on any target ground
      const overlaps = await tx
        .select({ id: groundAllocations.id })
        .from(groundAllocations)
        .where(
          and(
            inArray(groundAllocations.groundId, targetGroundIds),
            eq(groundAllocations.isActive, true),
            lt(groundAllocations.startAt, params.endAt),
            gt(groundAllocations.endAt, params.startAt)
          )
        );
      if (overlaps.length > 0) {
        throw new AppError(
          "One or more selected slots were just booked by another player. Please choose a different time.",
          409,
          "SLOT_CONFLICT"
        );
      }

      // Server-side pricing computation
      const turfRules = await tx
        .select()
        .from(pricingRules)
        .where(and(eq(pricingRules.turfId, turf.id), eq(pricingRules.isActive, true)));

      const quote = computeBookingQuote({
        businessDate: params.businessDate,
        startOffset: bounds.startOffset,
        endOffset: bounds.endOffset,
        scope: params.scope,
        fullTurfMultiplier: Number(turf.fullTurfMultiplier),
        rules: turfRules,
      });

      const isRazorpay = params.paymentMethod === "RAZORPAY";
      const holdExpiresAt = isRazorpay
        ? new Date(now.getTime() + settings.hold_duration_minutes * 60 * 1000)
        : null;

      const [inserted] = await tx
        .insert(bookings)
        .values({
          bookingCode: generateBookingCode(params.businessDate),
          source: "ONLINE",
          scope: params.scope,
          turfId: turf.id,
          userId: params.userId,
          customerName: params.userName,
          customerPhone: params.userPhone,
          businessDate: params.businessDate,
          startAt: params.startAt,
          endAt: params.endAt,
          durationMinutes: bounds.durationMinutes,
          status: isRazorpay ? "HOLD" : "CONFIRMED",
          paymentMethod: params.paymentMethod,
          paymentStatus: isRazorpay ? "PENDING" : "UNPAID",
          subtotalPaise: quote.subtotalPaise,
          discountPaise: quote.discountPaise,
          totalPaise: quote.totalPaise,
          priceBreakdown: quote.breakdown,
          holdExpiresAt,
          idempotencyKey: params.idempotencyKey ?? null,
          notes: params.notes ?? null,
        })
        .returning();

      if (!inserted) {
        throw new AppError("Failed to create booking.", 500, "INSERT_FAILED");
      }

      await tx.insert(groundAllocations).values(
        targetGroundIds.map((groundId) => ({
          bookingId: inserted.id,
          groundId,
          startAt: params.startAt,
          endAt: params.endAt,
          isActive: true,
        }))
      );

      await writeAuditLog(tx as unknown as AppDb, {
        actorType: "USER",
        actorId: params.userId,
        actorLabel: `${params.userName} (${params.userPhone})`,
        action: isRazorpay ? "BOOKING_HOLD_CREATED" : "BOOKING_PAY_AT_TURF_CONFIRMED",
        entityType: "booking",
        entityId: inserted.id,
        afterJson: {
          bookingCode: inserted.bookingCode,
          scope: params.scope,
          groundIds: targetGroundIds,
          totalPaise: quote.totalPaise,
          businessDate: params.businessDate,
        },
        ip: params.ip,
      });

      return inserted;
    });
  } catch (err) {
    if (isPgExclusionViolation(err)) {
      throw new AppError(
        "Slot was just taken by another player. Please pick another time.",
        409,
        "SLOT_CONFLICT"
      );
    }
    if (isPgUniqueViolation(err) && params.idempotencyKey) {
      const [existing] = await db
        .select()
        .from(bookings)
        .where(eq(bookings.idempotencyKey, params.idempotencyKey));
      if (existing) {
        return { booking: existing, payment: null, deduplicated: true };
      }
    }
    throw err;
  }

  let paymentRow: typeof payments.$inferSelect | null = null;
  let razorpayOrder: {
    id: string;
    amount: number;
    currency: string;
    mock: boolean;
  } | null = null;

  if (params.paymentMethod === "RAZORPAY") {
    try {
      const order = await createRazorpayOrder({
        amountPaise: createdBooking.totalPaise,
        receipt: createdBooking.bookingCode,
        notes: {
          bookingId: createdBooking.id,
          bookingCode: createdBooking.bookingCode,
        },
      });
      razorpayOrder = {
        id: order.id,
        amount: order.amount,
        currency: order.currency,
        mock: order.mock,
      };
      const [p] = await db
        .insert(payments)
        .values({
          bookingId: createdBooking.id,
          provider: "RAZORPAY",
          razorpayOrderId: order.id,
          amountPaise: createdBooking.totalPaise,
          status: "CREATED",
        })
        .returning();
      paymentRow = p ?? null;
    } catch (err) {
      // Roll back the hold immediately if payment gateway fails
      await db
        .update(bookings)
        .set({ status: "EXPIRED", cancelledReason: "Payment gateway order creation failed" })
        .where(eq(bookings.id, createdBooking.id));
      await db
        .update(groundAllocations)
        .set({ isActive: false })
        .where(eq(groundAllocations.bookingId, createdBooking.id));
      await invalidateAvailability(params.businessDate);
      throw err;
    }
  }

  await invalidateAvailability(params.businessDate);

  return {
    booking: createdBooking,
    payment: paymentRow,
    razorpayOrder,
    deduplicated: false,
  };
}

/**
 * Admin / Ground Staff atomic creation of offline booking or maintenance block.
 */
export async function createOfflineOrBlockBooking(
  db: AppDb,
  params: {
    adminId: string;
    adminLabel: string;
    source: "OFFLINE" | "BLOCK";
    turfId: string;
    scope: BookingScope;
    groundId?: string | null;
    businessDate: string;
    startAt: Date;
    endAt: Date;
    customerName: string;
    customerPhone: string;
    paymentMethod: PaymentMethod;
    paymentStatus: PaymentStatus;
    customTotalPaise?: number;
    notes?: string;
    ip?: string;
  }
) {
  const now = new Date();
  const bounds = validateSlotBounds(params.businessDate, params.startAt, params.endAt, now, {
    allowPast: true,
  });
  if (!bounds.ok) {
    throw new AppError(bounds.error, 400, "INVALID_SLOT");
  }

  await expireOverdueHolds(db);

  let inserted: typeof bookings.$inferSelect;
  try {
    inserted = await db.transaction(async (tx) => {
      const [turf] = await tx
        .select()
        .from(turfs)
        .where(eq(turfs.id, params.turfId));
      if (!turf) {
        throw new AppError("Turf not found.", 404, "TURF_NOT_FOUND");
      }

      const targetGroundIds = await resolveTargetGroundIds(
        tx as unknown as AppDb,
        params.turfId,
        params.scope,
        params.groundId
      );

      for (const gid of targetGroundIds) {
        await tx.execute(sql`SELECT id FROM grounds WHERE id = ${gid} FOR UPDATE`);
      }

      const overlaps = await tx
        .select({ id: groundAllocations.id })
        .from(groundAllocations)
        .where(
          and(
            inArray(groundAllocations.groundId, targetGroundIds),
            eq(groundAllocations.isActive, true),
            lt(groundAllocations.startAt, params.endAt),
            gt(groundAllocations.endAt, params.startAt)
          )
        );
      if (overlaps.length > 0) {
        throw new AppError(
          "Selected slot overlaps with an existing active booking or block.",
          409,
          "SLOT_CONFLICT"
        );
      }

      let subtotalPaise = 0;
      let discountPaise = 0;
      let totalPaise = 0;
      let breakdown: typeof bookings.$inferInsert.priceBreakdown = [];

      if (params.source === "OFFLINE") {
        const turfRules = await tx
          .select()
          .from(pricingRules)
          .where(and(eq(pricingRules.turfId, turf.id), eq(pricingRules.isActive, true)));

        const quote = computeBookingQuote({
          businessDate: params.businessDate,
          startOffset: bounds.startOffset,
          endOffset: bounds.endOffset,
          scope: params.scope,
          fullTurfMultiplier: Number(turf.fullTurfMultiplier),
          rules: turfRules,
        });
        subtotalPaise = quote.subtotalPaise;
        discountPaise = quote.discountPaise;
        totalPaise =
          params.customTotalPaise !== undefined
            ? params.customTotalPaise
            : quote.totalPaise;
        if (params.customTotalPaise !== undefined && params.customTotalPaise < subtotalPaise) {
          discountPaise = subtotalPaise - params.customTotalPaise;
        }
        breakdown = quote.breakdown;
      }

      const [row] = await tx
        .insert(bookings)
        .values({
          bookingCode: generateBookingCode(params.businessDate),
          source: params.source,
          scope: params.scope,
          turfId: turf.id,
          createdByAdminId: params.adminId,
          customerName: params.customerName,
          customerPhone: params.customerPhone || "OFFLINE",
          businessDate: params.businessDate,
          startAt: params.startAt,
          endAt: params.endAt,
          durationMinutes: bounds.durationMinutes,
          status: "CONFIRMED",
          paymentMethod: params.source === "BLOCK" ? "NONE" : params.paymentMethod,
          paymentStatus: params.source === "BLOCK" ? "UNPAID" : params.paymentStatus,
          subtotalPaise,
          discountPaise,
          totalPaise,
          priceBreakdown: breakdown,
          notes: params.notes ?? null,
        })
        .returning();

      if (!row) {
        throw new AppError("Failed to create offline booking.", 500, "INSERT_FAILED");
      }

      await tx.insert(groundAllocations).values(
        targetGroundIds.map((groundId) => ({
          bookingId: row.id,
          groundId,
          startAt: params.startAt,
          endAt: params.endAt,
          isActive: true,
        }))
      );

      if (params.source === "OFFLINE" && params.paymentStatus === "PAID") {
        await tx.insert(payments).values({
          bookingId: row.id,
          provider: "OFFLINE",
          amountPaise: totalPaise,
          status: "CAPTURED",
          paidAt: now,
        });
      }

      await writeAuditLog(tx as unknown as AppDb, {
        actorType: "ADMIN",
        actorId: params.adminId,
        actorLabel: params.adminLabel,
        action:
          params.source === "BLOCK" ? "MAINTENANCE_BLOCK_CREATED" : "OFFLINE_BOOKING_CREATED",
        entityType: "booking",
        entityId: row.id,
        afterJson: {
          bookingCode: row.bookingCode,
          groundIds: targetGroundIds,
          customerName: params.customerName,
          totalPaise,
          paymentMethod: row.paymentMethod,
          paymentStatus: row.paymentStatus,
        },
        ip: params.ip,
      });

      return row;
    });
  } catch (err) {
    if (isPgExclusionViolation(err)) {
      throw new AppError(
        "Selected slot overlaps with an existing booking.",
        409,
        "SLOT_CONFLICT"
      );
    }
    throw err;
  }

  await invalidateAvailability(params.businessDate);
  return inserted;
}

/**
 * Helper to fetch human-readable ground codes attached to a list of booking IDs.
 */
export async function getGroundCodesByBookingIds(
  db: AppDb,
  bookingIds: string[]
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (bookingIds.length === 0) return map;

  const rows = await db
    .select({
      bookingId: groundAllocations.bookingId,
      code: grounds.code,
    })
    .from(groundAllocations)
    .innerJoin(grounds, eq(groundAllocations.groundId, grounds.id))
    .where(inArray(groundAllocations.bookingId, bookingIds))
    .orderBy(asc(grounds.code));

  for (const r of rows) {
    const list = map.get(r.bookingId) ?? [];
    list.push(r.code);
    map.set(r.bookingId, list);
  }
  return map;
}

export { dateToBusinessOffset, ne };
