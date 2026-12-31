import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";

process.env.PGLITE_DATA_DIR = "memory://";
process.env.DATABASE_URL = "";

import { getDbRuntime, resetDbRuntimeForTests } from "@/db";
import {
  adminUsers,
  commissionLedger,
  financialLedger,
  receipts,
  resourceAllocations,
  roleAssignments,
  users,
  venuePricingRules,
  venueSchedules,
  venues,
} from "@/db/schema";
import {
  approveBookingRequest,
  cancelBookingByCustomer,
  cancelBookingByVenue,
  checkInBooking,
  completeBookingAndRecordCollection,
  confirmAttendance,
  expirePendingApprovals,
  expirePendingPayments,
  markBookingNoShow,
  markReservationFeeCaptured,
  processAttendanceRemindersAndAutoCancel,
  rejectBookingRequest,
  submitBookingRequest,
} from "@/lib/marketplace/booking-lifecycle";
import { computeCustomerCancelRefundPercent } from "@/lib/marketplace/pricing";
import {
  addCalendarDays,
  formatDateInTimezone,
  venueLocalMinuteToUtc,
} from "@/lib/marketplace/timezone";
import {
  createOwnerAccount,
  createVenuePackage,
  createVenueResource,
  registerVenue,
  seedMarketplaceDefaults,
} from "@/lib/marketplace/venue-service";

describe("Bookyourplace (BYT) Phase 2 — Booking Request & Manual Approval Lifecycle", () => {
  let saId = "";
  let ownerUserId = "";
  let managerUserId = "";
  let staffUserId = "";
  let custId = "";
  let custNoShowId = "";
  let ownerId = "";
  let venueId = "";
  let dubaiVenueId = "";
  let pkgSingleId = "";
  let pkgDubaiId = "";

  const baseNow = new Date("2026-12-26T06:00:00.000Z"); // 11:30 AM IST

  beforeAll(async () => {
    const { db } = await getDbRuntime();
    const { cricketSportId } = await seedMarketplaceDefaults(db);

    const mkAdmin = async (
      email: string,
      name: string,
      role: "SUPER_ADMIN" | "OWNER" | "MANAGER" | "STAFF"
    ) => {
      const [r] = await db
        .insert(adminUsers)
        .values({ email, name, role, passwordHash: "scrypt:test:hash" })
        .returning();
      return r!.id;
    };

    saId = await mkAdmin("lc.sa@byt.test", "SA", "SUPER_ADMIN");
    ownerUserId = await mkAdmin("lc.owner@byt.test", "Owner", "OWNER");
    managerUserId = await mkAdmin("lc.mgr@byt.test", "Manager", "MANAGER");
    staffUserId = await mkAdmin("lc.staff@byt.test", "Staff", "STAFF");

    const sa = { id: saId, role: "SUPER_ADMIN" as const };
    const owner = await createOwnerAccount(db, sa, {
      adminUserId: ownerUserId,
      businessName: "BYT Lifecycle Arena Group",
      commissionRateBps: 200, // 2%
    });
    ownerId = owner.id;

    // Venue with OPTIONAL ₹200 reservation fee, 15m approval deadline, Asia/Kolkata
    const v = await registerVenue(db, sa, {
      ownerId,
      slug: "byt-lifecycle-ist",
      name: "BYT Lifecycle Cricket Park",
      timezone: "Asia/Kolkata",
      reservationFeeMode: "OPTIONAL",
      approvalDeadlineMinutes: 15,
    });
    venueId = v.id;
    await db
      .update(venues)
      .set({
        reservationFeeConfig: { type: "FLAT", flatPaise: 20000 }, // ₹200
        // Deliberately weaker venue cancel policy — platform floor must override it!
        cancelPolicyJson: [
          { minHoursBefore: 48, refundPercent: 50 },
          { minHoursBefore: 0, refundPercent: 0 },
        ],
      })
      .where(eq(venues.id, venueId));

    await db.insert(venueSchedules).values({
      venueId,
      dayOfWeek: null,
      openMinuteOfDay: 330, // 05:30
      totalOperatingMinutes: 1200, // -> 01:30 next day
    });

    await db.insert(venuePricingRules).values([
      {
        venueId,
        dayType: "WEEKDAY",
        startMinute: 0,
        endMinute: 1200,
        ratePerHourPaise: 100000, // ₹1,000/hr
        label: "Standard Weekday",
        isPeak: false,
      },
      {
        venueId,
        dayType: "WEEKEND",
        startMinute: 0,
        endMinute: 1200,
        ratePerHourPaise: 100000, // ₹1,000/hr
        label: "Standard Weekend",
        isPeak: false,
      },
    ]);

    const res1 = await createVenueResource(db, sa, {
      venueId,
      sportId: cricketSportId,
      code: "P1",
      name: "Pitch 1",
    });
    pkgSingleId = (
      await createVenuePackage(db, sa, {
        venueId,
        code: "P1-STD",
        name: "Pitch 1 Standard",
        resourceIds: [res1.id],
      })
    ).id;

    // Second venue in non-IST timezone (Asia/Dubai)
    const vDubai = await registerVenue(db, sa, {
      ownerId,
      slug: "byt-dubai-venue",
      name: "BYT Dubai Turf",
      timezone: "Asia/Dubai",
      reservationFeeMode: "NONE",
    });
    dubaiVenueId = vDubai.id;
    await db.insert(venueSchedules).values({
      venueId: dubaiVenueId,
      dayOfWeek: null,
      openMinuteOfDay: 480, // 08:00 local
      totalOperatingMinutes: 960, // -> 00:00
    });
    await db.insert(venuePricingRules).values([
      {
        venueId: dubaiVenueId,
        dayType: "WEEKDAY",
        startMinute: 0,
        endMinute: 960,
        ratePerHourPaise: 120000,
        label: "Dubai Standard",
        isPeak: false,
      },
      {
        venueId: dubaiVenueId,
        dayType: "WEEKEND",
        startMinute: 0,
        endMinute: 960,
        ratePerHourPaise: 120000,
        label: "Dubai Weekend",
        isPeak: false,
      },
    ]);
    const rDubai = await createVenueResource(db, sa, {
      venueId: dubaiVenueId,
      sportId: cricketSportId,
      code: "D1",
      name: "Dubai Ground 1",
    });
    pkgDubaiId = (
      await createVenuePackage(db, sa, {
        venueId: dubaiVenueId,
        code: "D1-STD",
        name: "Dubai Single",
        resourceIds: [rDubai.id],
      })
    ).id;

    await db.insert(roleAssignments).values([
      {
        adminUserId: managerUserId,
        ownerId,
        venueId,
        role: "MANAGER",
        permissions: ["bookings.view", "bookings.approve", "bookings.manage"],
      },
      {
        adminUserId: staffUserId,
        ownerId,
        venueId,
        role: "STAFF",
        permissions: ["bookings.view", "checkin.qr", "collections.record", "noshow.mark"],
      },
    ]);

    const [c1] = await db
      .insert(users)
      .values({ phoneE164: "+919500000001", username: "MainCustomer" })
      .returning();
    const [c2] = await db
      .insert(users)
      .values({ phoneE164: "+919500000002", username: "RepeatNoShow" })
      .returning();
    custId = c1!.id;
    custNoShowId = c2!.id;
  });

  afterAll(async () => {
    await resetDbRuntimeForTests();
  });

  it("enforces customer-protection refund floor (>24h: 100%, 4-24h: 50%, <4h: 0%)", () => {
    const weakerVenueTiers = [
      { minHoursBefore: 48, refundPercent: 50 },
      { minHoursBefore: 0, refundPercent: 0 },
    ];
    expect(
      computeCustomerCancelRefundPercent({
        hoursBeforeStart: 30,
        venueTiers: weakerVenueTiers,
      })
    ).toBe(100);
    expect(
      computeCustomerCancelRefundPercent({
        hoursBeforeStart: 12,
        venueTiers: weakerVenueTiers,
      })
    ).toBe(50);
    expect(
      computeCustomerCancelRefundPercent({
        hoursBeforeStart: 2,
        venueTiers: weakerVenueTiers,
      })
    ).toBe(0);

    // Venue offering MORE generous policy is respected
    expect(
      computeCustomerCancelRefundPercent({
        hoursBeforeStart: 2,
        venueTiers: [{ minHoursBefore: 0, refundPercent: 75 }],
      })
    ).toBe(75);
  });

  it("runs full paid-fee lifecycle: PENDING_PAYMENT -> CAPTURE -> PENDING_APPROVAL (never APPROVED!) -> APPROVED -> CHECKED_IN -> COMPLETED with 2% commission & variance reason", async () => {
    const { db } = await getDbRuntime();
    const dateStr = addCalendarDays(formatDateInTimezone(baseNow, "Asia/Kolkata"), 2);
    const startAt = venueLocalMinuteToUtc(dateStr, 600, "Asia/Kolkata"); // 10:00 IST
    const endAt = venueLocalMinuteToUtc(dateStr, 660, "Asia/Kolkata"); // 11:00 IST

    // 1. Submit request choosing ₹200 reservation fee
    const req1 = await submitBookingRequest(db, {
      customerId: custId,
      venueId,
      packageId: pkgSingleId,
      businessDate: dateStr,
      startAt,
      endAt,
      payReservationFee: true,
      idempotencyKey: "idem-lifecycle-paid-1",
      now: baseNow,
    });
    expect(req1.booking.status).toBe("PENDING_PAYMENT");
    expect(req1.booking.totalPaise).toBe(100000); // ₹1,000
    expect(req1.booking.reservationFeePaise).toBe(20000); // ₹200

    // Duplicate idempotency key returns same booking
    const dup = await submitBookingRequest(db, {
      customerId: custId,
      venueId,
      packageId: pkgSingleId,
      businessDate: dateStr,
      startAt,
      endAt,
      payReservationFee: true,
      idempotencyKey: "idem-lifecycle-paid-1",
      now: baseNow,
    });
    expect(dup.deduplicated).toBe(true);
    expect(dup.booking.id).toBe(req1.booking.id);

    // 2. Payment captured -> moves STRICTLY to PENDING_APPROVAL (NEVER APPROVED!)
    const capture = await markReservationFeeCaptured(db, {
      bookingId: req1.booking.id,
      paidAmountPaise: 20000,
      paymentReferenceId: "cf_pay_001",
      now: new Date(baseNow.getTime() + 60_000),
    });
    expect(capture.outcome).toBe("MOVED_TO_PENDING_APPROVAL");
    expect(capture.booking.status).toBe("PENDING_APPROVAL");
    expect(capture.booking.reservationFeeStatus).toBe("PAID");
    expect(capture.booking.remainingDuePaise).toBe(80000); // ₹1,000 - ₹200 = ₹800

    // Duplicate webhook capture is idempotent no-op
    const dupCapture = await markReservationFeeCaptured(db, {
      bookingId: req1.booking.id,
      paidAmountPaise: 20000,
      paymentReferenceId: "cf_pay_001",
    });
    expect(dupCapture.outcome).toBe("DUPLICATE_NOOP");

    // 3. Manager manually approves
    const approved = await approveBookingRequest(
      db,
      { id: managerUserId, role: "MANAGER" },
      { bookingId: req1.booking.id, now: new Date(baseNow.getTime() + 120_000) }
    );
    expect(approved.status).toBe("APPROVED");

    // 4. Customer confirms attendance (keeps booking active, no extra charge/2nd approval)
    const confirmed = await confirmAttendance(db, {
      customerId: custId,
      bookingId: req1.booking.id,
      now: new Date(startAt.getTime() - 25 * 60_000),
    });
    expect(confirmed.status).toBe("ATTENDANCE_CONFIRMED");

    // 5. Staff checks in
    const checkedIn = await checkInBooking(
      db,
      { id: staffUserId, role: "STAFF" },
      { bookingId: req1.booking.id, now: startAt }
    );
    expect(checkedIn.status).toBe("CHECKED_IN");

    // 6. Staff tries to record ₹750 (differs from ₹800 remaining) WITHOUT variance reason -> 422!
    await expect(
      completeBookingAndRecordCollection(
        db,
        { id: staffUserId, role: "STAFF" },
        {
          bookingId: req1.booking.id,
          actualCollectedPaise: 75000,
          collectionMethod: "UPI",
          now: endAt,
        }
      )
    ).rejects.toThrow(/reason is required/i);

    // 7. With mandatory variance reason -> succeeds, receipt created, 2% commission on ACTUAL ₹750 (= ₹15 = 1500 paise)
    const done = await completeBookingAndRecordCollection(
      db,
      { id: staffUserId, role: "STAFF" },
      {
        bookingId: req1.booking.id,
        actualCollectedPaise: 75000,
        collectionMethod: "UPI",
        varianceReason: "Floodlight tripped for 10 min goodwill discount",
        now: endAt,
      }
    );
    expect(done.booking.status).toBe("COMPLETED");
    expect(done.booking.collectionStatus).toBe("COLLECTED_VARIANCE");
    expect(done.commissionPaise).toBe(1900); // 2% of total collected ₹950 (₹200 advance + ₹750 venue, NOT quoted ₹1,000!)
    expect(done.receipt.reservationFeePaise).toBe(20000);
    expect(done.receipt.remainingDuePaise).toBe(80000);
    expect(done.receipt.actualCollectedPaise).toBe(75000);
    expect(done.receipt.variancePaise).toBe(-5000);

    const [savedReceipt] = await db
      .select()
      .from(receipts)
      .where(eq(receipts.bookingId, req1.booking.id));
    expect(savedReceipt?.varianceReason).toContain("Floodlight tripped");

    const commRows = await db
      .select()
      .from(commissionLedger)
      .where(eq(commissionLedger.bookingId, req1.booking.id));
    expect(commRows).toHaveLength(1);
    expect(commRows[0]!.baseAmountPaise).toBe(95000);
    expect(commRows[0]!.amountPaise).toBe(1900);
  });

  it("handles owner rejection and approval timeout with full allocation release & 100% refund", async () => {
    const { db } = await getDbRuntime();
    const dateStr = addCalendarDays(formatDateInTimezone(baseNow, "Asia/Kolkata"), 3);

    // Case A: Reject
    const rStart = venueLocalMinuteToUtc(dateStr, 600, "Asia/Kolkata");
    const rEnd = venueLocalMinuteToUtc(dateStr, 660, "Asia/Kolkata");
    const reqA = await submitBookingRequest(db, {
      customerId: custId,
      venueId,
      packageId: pkgSingleId,
      businessDate: dateStr,
      startAt: rStart,
      endAt: rEnd,
      payReservationFee: true,
      now: baseNow,
    });
    await markReservationFeeCaptured(db, {
      bookingId: reqA.booking.id,
      paidAmountPaise: 20000,
      paymentReferenceId: "cf_pay_rej",
      now: baseNow,
    });
    const rejected = await rejectBookingRequest(
      db,
      { id: ownerUserId, role: "OWNER" },
      { bookingId: reqA.booking.id, reason: "Pitch maintenance", now: baseNow }
    );
    expect(rejected.booking.status).toBe("REJECTED");
    expect(rejected.booking.reservationFeeStatus).toBe("REFUND_PENDING");
    expect(rejected.refundPaise).toBe(20000); // 100% refund

    const allocsA = await db
      .select()
      .from(resourceAllocations)
      .where(eq(resourceAllocations.bookingId, reqA.booking.id));
    expect(allocsA.every((a) => !a.isActive)).toBe(true);

    // Case B: Approval deadline expiry (15m)
    const reqB = await submitBookingRequest(db, {
      customerId: custId,
      venueId,
      packageId: pkgSingleId,
      businessDate: dateStr,
      startAt: rStart,
      endAt: rEnd,
      payReservationFee: true,
      now: baseNow,
    });
    await markReservationFeeCaptured(db, {
      bookingId: reqB.booking.id,
      paidAmountPaise: 20000,
      paymentReferenceId: "cf_pay_exp",
      now: baseNow,
    });
    const swept = await expirePendingApprovals(
      db,
      new Date(baseNow.getTime() + 16 * 60_000)
    );
    expect(swept.expiredCount).toBe(1);
    expect(swept.refundedCount).toBe(1);
  });

  it("NEVER confirms a booking on a late/delayed payment capture after checkout expiry", async () => {
    const { db } = await getDbRuntime();
    const dateStr = addCalendarDays(formatDateInTimezone(baseNow, "Asia/Kolkata"), 4);
    const startAt = venueLocalMinuteToUtc(dateStr, 720, "Asia/Kolkata");
    const endAt = venueLocalMinuteToUtc(dateStr, 780, "Asia/Kolkata");

    const req = await submitBookingRequest(db, {
      customerId: custId,
      venueId,
      packageId: pkgSingleId,
      businessDate: dateStr,
      startAt,
      endAt,
      payReservationFee: true,
      now: baseNow,
    });
    expect(req.booking.status).toBe("PENDING_PAYMENT");

    // Checkout expires after 10m
    const expired = await expirePendingPayments(
      db,
      new Date(baseNow.getTime() + 11 * 60_000)
    );
    expect(expired).toBe(1);

    // Delayed webhook arrives after expiry -> MUST refund 100%, NEVER confirm!
    const late = await markReservationFeeCaptured(db, {
      bookingId: req.booking.id,
      paidAmountPaise: 20000,
      paymentReferenceId: "cf_pay_late",
      now: new Date(baseNow.getTime() + 12 * 60_000),
    });
    expect(late.outcome).toBe("LATE_CAPTURE_REFUND_PENDING");
    expect(late.booking.status).toBe("PAYMENT_FAILED");
    expect(late.booking.reservationFeeStatus).toBe("REFUND_PENDING");

    const refundEntries = await db
      .select()
      .from(financialLedger)
      .where(eq(financialLedger.bookingId, req.booking.id));
    expect(
      refundEntries.some(
        (e) => e.entryType === "REFUND_INITIATED_FULL" && e.amountPaise === 20000
      )
    ).toBe(true);
  });

  it("refunds 100% when customer cancels while PENDING_APPROVAL, and uses tiered schedule after approval", async () => {
    const { db } = await getDbRuntime();
    const dateStr = addCalendarDays(formatDateInTimezone(baseNow, "Asia/Kolkata"), 3);

    // Pending approval cancel -> 100%
    const r1 = await submitBookingRequest(db, {
      customerId: custId,
      venueId,
      packageId: pkgSingleId,
      businessDate: dateStr,
      startAt: venueLocalMinuteToUtc(dateStr, 840, "Asia/Kolkata"),
      endAt: venueLocalMinuteToUtc(dateStr, 900, "Asia/Kolkata"),
      payReservationFee: true,
      now: baseNow,
    });
    await markReservationFeeCaptured(db, {
      bookingId: r1.booking.id,
      paidAmountPaise: 20000,
      paymentReferenceId: "cf_pay_c1",
      now: baseNow,
    });
    const c1 = await cancelBookingByCustomer(db, {
      customerId: custId,
      bookingId: r1.booking.id,
      now: baseNow,
    });
    expect(c1.refundPercent).toBe(100);
    expect(c1.refundPaise).toBe(20000);

    // Approved cancel 12h before start -> 50% (even with weaker venue policy!)
    const start2 = venueLocalMinuteToUtc(dateStr, 960, "Asia/Kolkata");
    const r2 = await submitBookingRequest(db, {
      customerId: custId,
      venueId,
      packageId: pkgSingleId,
      businessDate: dateStr,
      startAt: start2,
      endAt: venueLocalMinuteToUtc(dateStr, 1020, "Asia/Kolkata"),
      payReservationFee: true,
      now: baseNow,
    });
    await markReservationFeeCaptured(db, {
      bookingId: r2.booking.id,
      paidAmountPaise: 20000,
      paymentReferenceId: "cf_pay_c2",
      now: baseNow,
    });
    await approveBookingRequest(
      db,
      { id: managerUserId, role: "MANAGER" },
      { bookingId: r2.booking.id, now: baseNow }
    );
    const c2 = await cancelBookingByCustomer(db, {
      customerId: custId,
      bookingId: r2.booking.id,
      now: new Date(start2.getTime() - 12 * 60 * 60_000),
    });
    expect(c2.refundPercent).toBe(50);
    expect(c2.refundPaise).toBe(10000);
    expect(c2.booking.status).toBe("CANCELLED_BY_CUSTOMER");

    // Venue-initiated cancel -> 100%
    const start3 = venueLocalMinuteToUtc(dateStr, 1080, "Asia/Kolkata");
    const r3 = await submitBookingRequest(db, {
      customerId: custId,
      venueId,
      packageId: pkgSingleId,
      businessDate: dateStr,
      startAt: start3,
      endAt: venueLocalMinuteToUtc(dateStr, 1140, "Asia/Kolkata"),
      payReservationFee: true,
      now: baseNow,
    });
    await markReservationFeeCaptured(db, {
      bookingId: r3.booking.id,
      paidAmountPaise: 20000,
      paymentReferenceId: "cf_pay_c3",
      now: baseNow,
    });
    await approveBookingRequest(
      db,
      { id: managerUserId, role: "MANAGER" },
      { bookingId: r3.booking.id, now: baseNow }
    );
    const c3 = await cancelBookingByVenue(
      db,
      { id: managerUserId, role: "MANAGER" },
      { bookingId: r3.booking.id, reason: "Heavy rain" }
    );
    expect(c3.refundPaise).toBe(20000);
    expect(c3.booking.status).toBe("CANCELLED_BY_VENUE");
  });

  it("sends 30m/10m attendance reminders, auto-cancels at 5m, and skips reminders for <60m bookings while STILL requiring approval", async () => {
    const { db } = await getDbRuntime();
    const dateStr = addCalendarDays(formatDateInTimezone(baseNow, "Asia/Kolkata"), 1);
    const startAt = venueLocalMinuteToUtc(dateStr, 600, "Asia/Kolkata"); // 10:00 IST next day
    const endAt = venueLocalMinuteToUtc(dateStr, 660, "Asia/Kolkata");

    // Standard booking (>60m ahead)
    const req = await submitBookingRequest(db, {
      customerId: custId,
      venueId,
      packageId: pkgSingleId,
      businessDate: dateStr,
      startAt,
      endAt,
      payReservationFee: false,
      now: baseNow,
    });
    expect(req.booking.status).toBe("PENDING_APPROVAL");
    expect(req.booking.skipAttendanceReminders).toBe(false);

    await approveBookingRequest(
      db,
      { id: ownerUserId, role: "OWNER" },
      { bookingId: req.booking.id, now: baseNow }
    );

    const t30 = await processAttendanceRemindersAndAutoCancel(
      db,
      new Date(startAt.getTime() - 29 * 60_000)
    );
    expect(t30.reminded30m).toContain(req.booking.id);

    const t10 = await processAttendanceRemindersAndAutoCancel(
      db,
      new Date(startAt.getTime() - 9 * 60_000)
    );
    expect(t10.reminded10m).toContain(req.booking.id);

    const t5 = await processAttendanceRemindersAndAutoCancel(
      db,
      new Date(startAt.getTime() - 4 * 60_000)
    );
    expect(t5.autoCancelled).toContain(req.booking.id);

    // Booking made within 60m skips reminders, STILL requires manual approval!
    const soonStart = venueLocalMinuteToUtc(dateStr, 720, "Asia/Kolkata");
    const soonReq = await submitBookingRequest(db, {
      customerId: custId,
      venueId,
      packageId: pkgSingleId,
      businessDate: dateStr,
      startAt: soonStart,
      endAt: venueLocalMinuteToUtc(dateStr, 780, "Asia/Kolkata"),
      payReservationFee: false,
      now: new Date(soonStart.getTime() - 40 * 60_000),
    });
    expect(soonReq.booking.status).toBe("PENDING_APPROVAL");
    expect(soonReq.booking.skipAttendanceReminders).toBe(true);
  });

  it("warns and restricts free bookings after repeated no-shows", async () => {
    const { db } = await getDbRuntime();
    const dateStr = addCalendarDays(formatDateInTimezone(baseNow, "Asia/Kolkata"), 5);

    for (let i = 0; i < 3; i++) {
      const s = venueLocalMinuteToUtc(dateStr, 480 + i * 60, "Asia/Kolkata");
      const e = venueLocalMinuteToUtc(dateStr, 540 + i * 60, "Asia/Kolkata");
      const r = await submitBookingRequest(db, {
        customerId: custNoShowId,
        venueId,
        packageId: pkgSingleId,
        businessDate: dateStr,
        startAt: s,
        endAt: e,
        payReservationFee: false,
        now: baseNow,
      });
      await approveBookingRequest(
        db,
        { id: ownerUserId, role: "OWNER" },
        { bookingId: r.booking.id, now: baseNow }
      );
      const ns = await markBookingNoShow(
        db,
        { id: staffUserId, role: "STAFF" },
        { bookingId: r.booking.id, now: new Date(s.getTime() + 20 * 60_000) }
      );
      expect(ns.booking.status).toBe("NO_SHOW");
      expect(ns.warningInfo.warningCount).toBe(i + 1);
    }

    // 4th free booking is blocked with FREE_BOOKING_RESTRICTED
    await expect(
      submitBookingRequest(db, {
        customerId: custNoShowId,
        venueId,
        packageId: pkgSingleId,
        businessDate: dateStr,
        startAt: venueLocalMinuteToUtc(dateStr, 780, "Asia/Kolkata"),
        endAt: venueLocalMinuteToUtc(dateStr, 840, "Asia/Kolkata"),
        payReservationFee: false,
        now: baseNow,
      })
    ).rejects.toThrow(/temporarily restricted/i);

    // Paid reservation fee booking is STILL allowed!
    const paidAllowed = await submitBookingRequest(db, {
      customerId: custNoShowId,
      venueId,
      packageId: pkgSingleId,
      businessDate: dateStr,
      startAt: venueLocalMinuteToUtc(dateStr, 780, "Asia/Kolkata"),
      endAt: venueLocalMinuteToUtc(dateStr, 840, "Asia/Kolkata"),
      payReservationFee: true,
      now: baseNow,
    });
    expect(paidAllowed.booking.status).toBe("PENDING_PAYMENT");
  });

  it("validates bookings in the venue's own IANA timezone (Asia/Dubai)", async () => {
    const { db } = await getDbRuntime();
    const dDate = addCalendarDays(formatDateInTimezone(baseNow, "Asia/Dubai"), 2);
    // 08:00 Dubai = 04:00 UTC (valid)
    const ok = await submitBookingRequest(db, {
      customerId: custId,
      venueId: dubaiVenueId,
      packageId: pkgDubaiId,
      businessDate: dDate,
      startAt: venueLocalMinuteToUtc(dDate, 480, "Asia/Dubai"),
      endAt: venueLocalMinuteToUtc(dDate, 540, "Asia/Dubai"),
      payReservationFee: false,
      now: baseNow,
    });
    expect(ok.booking.venueTimezone).toBe("Asia/Dubai");
    expect(ok.booking.status).toBe("PENDING_APPROVAL");

    // 07:00 Dubai is before venue open (08:00) -> rejected
    await expect(
      submitBookingRequest(db, {
        customerId: custId,
        venueId: dubaiVenueId,
        packageId: pkgDubaiId,
        businessDate: dDate,
        startAt: venueLocalMinuteToUtc(dDate, 420, "Asia/Dubai"),
        endAt: venueLocalMinuteToUtc(dDate, 480, "Asia/Dubai"),
        payReservationFee: false,
        now: baseNow,
      })
    ).rejects.toThrow(/outside this venue's operating hours/i);
  });
});
