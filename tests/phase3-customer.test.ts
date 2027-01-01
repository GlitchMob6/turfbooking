import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { eq } from "drizzle-orm";

process.env.PGLITE_DATA_DIR = "memory://";
process.env.DATABASE_URL = "";
process.env.CASHFREE_MOCK_MODE = "true";

const mockState = vi.hoisted(() => ({
  user: null as null | {
    id: string;
    phoneE164: string | null;
    email: string | null;
    avatarUrl: string | null;
    authProvider: "PHONE_OTP" | "GOOGLE" | "BOTH";
    username: string | null;
    warningCount: number;
    freeBookingRestrictedUntil: Date | null;
  },
  clearedCookieCount: 0,
}));

vi.mock("@/lib/auth", () => ({
  getCurrentUser: async () => mockState.user,
  clearUserSessionCookie: async () => {
    mockState.clearedCookieCount += 1;
  },
  revokeCurrentUserSession: async () => {},
}));

import { getDbRuntime, resetDbRuntimeForTests } from "@/db";
import {
  adminUsers,
  disputes,
  marketplaceBookings,
  reviews,
  users,
  venueHolidays,
  venuePricingRules,
  venueSchedules,
  venues,
} from "@/db/schema";
import {
  approveBookingRequest,
  checkInBooking,
  completeBookingAndRecordCollection,
  submitBookingRequest,
} from "@/lib/marketplace/booking-lifecycle";
import {
  getPublicVenueDetail,
  getVenueAvailability,
} from "@/lib/marketplace/discovery-service";
import {
  acknowledgeReceipt,
  openDispute,
  submitVerifiedReview,
} from "@/lib/marketplace/receipts-disputes";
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
import { GET as reviewsGet } from "@/app/api/venues/[idOrSlug]/reviews/route";
import { GET as bookingsGet } from "@/app/api/marketplace/bookings/route";
import {
  GET as disputesGet,
  POST as disputesPost,
} from "@/app/api/marketplace/bookings/[id]/disputes/route";
import { POST as resumePaymentPost } from "@/app/api/marketplace/bookings/[id]/resume-payment/route";
import { DELETE as accountDelete } from "@/app/api/auth/account/route";

const SAME_ORIGIN = {
  "content-type": "application/json",
  origin: "https://bookyourplay.test",
  host: "bookyourplay.test",
};

describe("Phase 3 — Customer Website Backend Fixes & Contract Enrichment", () => {
  let saId = "";
  let ownerUserId = "";
  let venueId = "";
  let venueSlug = "";
  let pkgId = "";
  let customerAId = "";
  let customerBId = "";
  let customerCId = "";
  let completedBookingId = "";
  let pendingPayBookingId = "";

  const baseNow = new Date("2027-01-10T06:00:00.000Z");
  const todayLocal = formatDateInTimezone(new Date(), "Asia/Kolkata");
  const fullHolidayDate = addCalendarDays(todayLocal, 2);
  const partialHolidayDate = addCalendarDays(todayLocal, 3);

  beforeAll(async () => {
    const { db } = await getDbRuntime();
    const { cricketSportId } = await seedMarketplaceDefaults(db);

    const [sa] = await db
      .insert(adminUsers)
      .values({
        email: "p3c.sa@byp.test",
        name: "SA P3",
        role: "SUPER_ADMIN",
        passwordHash: "scrypt:test:hash",
      })
      .returning();
    const [owner] = await db
      .insert(adminUsers)
      .values({
        email: "p3c.owner@byp.test",
        name: "Owner P3",
        role: "OWNER",
        passwordHash: "scrypt:test:hash",
      })
      .returning();
    saId = sa!.id;
    ownerUserId = owner!.id;

    const ownerRec = await createOwnerAccount(
      db,
      { id: saId, role: "SUPER_ADMIN" },
      { adminUserId: ownerUserId, businessName: "P3 Customer Arena" }
    );
    const v = await registerVenue(
      db,
      { id: saId, role: "SUPER_ADMIN" },
      {
        ownerId: ownerRec.id,
        slug: "p3-customer-turf",
        name: "P3 Customer Turf",
        city: "Nashik",
        locality: "Gangapur Road",
        timezone: "Asia/Kolkata",
        slotStepMinutes: 60,
        minBookingMinutes: 60,
        maxBookingMinutes: 180,
        advanceBookingDays: 10,
        reservationFeeMode: "OPTIONAL",
      }
    );
    venueId = v.id;
    venueSlug = v.slug;
    await db
      .update(venues)
      .set({
        status: "ACTIVE",
        reservationFeeConfig: { type: "FLAT", flatPaise: 20000 },
      })
      .where(eq(venues.id, venueId));

    await db.insert(venueSchedules).values({
      venueId,
      dayOfWeek: null,
      openMinuteOfDay: 300,
      totalOperatingMinutes: 1200,
    });
    await db.insert(venuePricingRules).values([
      {
        venueId,
        dayType: "WEEKDAY",
        startMinute: 0,
        endMinute: 1200,
        ratePerHourPaise: 100000,
        label: "Weekday",
        isPeak: false,
      },
      {
        venueId,
        dayType: "WEEKEND",
        startMinute: 0,
        endMinute: 1200,
        ratePerHourPaise: 100000,
        label: "Weekend",
        isPeak: false,
      },
    ]);

    const res = await createVenueResource(
      db,
      { id: saId, role: "SUPER_ADMIN" },
      { venueId, sportId: cricketSportId, code: "G1", name: "Ground 1" }
    );
    pkgId = (
      await createVenuePackage(
        db,
        { id: saId, role: "SUPER_ADMIN" },
        { venueId, code: "PKG-G1", name: "Pitch 1", resourceIds: [res.id] }
      )
    ).id;

    // Seed full-day & partial-day holidays
    const partialStart = venueLocalMinuteToUtc(partialHolidayDate, 300 + 300, "Asia/Kolkata");
    const partialEnd = venueLocalMinuteToUtc(partialHolidayDate, 300 + 420, "Asia/Kolkata");
    await db.insert(venueHolidays).values([
      {
        venueId,
        holidayDate: fullHolidayDate,
        reason: "Annual Maintenance",
        isFullDay: true,
      },
      {
        venueId,
        holidayDate: partialHolidayDate,
        reason: "Turf Brushing",
        isFullDay: false,
        startAt: partialStart,
        endAt: partialEnd,
      },
    ]);

    const [ca] = await db
      .insert(users)
      .values({
        phoneE164: "+919000000001",
        email: "ca@byp.test",
        username: "Customer A",
      })
      .returning();
    const [cb] = await db
      .insert(users)
      .values({
        phoneE164: "+919000000002",
        email: "cb@byp.test",
        username: "Customer B",
      })
      .returning();
    const [cc] = await db
      .insert(users)
      .values({
        phoneE164: "+919000000003",
        email: "cc@byp.test",
        username: "Customer C",
      })
      .returning();
    customerAId = ca!.id;
    customerBId = cb!.id;
    customerCId = cc!.id;

    // Complete a booking for customer A so we can test receipt, review, and disputes
    const day1 = addCalendarDays(formatDateInTimezone(baseNow, "Asia/Kolkata"), 1);
    const s1 = venueLocalMinuteToUtc(day1, 300 + 240, "Asia/Kolkata");
    const e1 = venueLocalMinuteToUtc(day1, 300 + 300, "Asia/Kolkata");
    const { booking: b1 } = await submitBookingRequest(db, {
      customerId: customerAId,
      venueId,
      packageId: pkgId,
      businessDate: day1,
      startAt: s1,
      endAt: e1,
      payReservationFee: false,
      now: baseNow,
    });
    await approveBookingRequest(
      db,
      { id: ownerUserId, role: "OWNER" },
      { bookingId: b1.id, now: baseNow }
    );
    await checkInBooking(db, { id: ownerUserId, role: "OWNER" }, {
      bookingId: b1.id,
      manualOverride: true,
      bookingCode: b1.bookingCode,
      reason: "test",
      now: s1,
    });
    await completeBookingAndRecordCollection(db, { id: ownerUserId, role: "OWNER" }, {
      bookingId: b1.id,
      actualCollectedPaise: 100000,
      collectionMethod: "CASH",
      now: e1,
    });
    completedBookingId = b1.id;

    await submitVerifiedReview(db, {
      customerId: customerAId,
      bookingId: b1.id,
      rating: 5,
      comment: "Great pitch!",
      now: e1,
    });
    await acknowledgeReceipt(db, {
      customerId: customerAId,
      bookingId: b1.id,
      now: e1,
    });

    // Pending payment booking for customer B
    const s2 = venueLocalMinuteToUtc(day1, 300 + 480, "Asia/Kolkata");
    const e2 = venueLocalMinuteToUtc(day1, 300 + 540, "Asia/Kolkata");
    const { booking: b2 } = await submitBookingRequest(db, {
      customerId: customerBId,
      venueId,
      packageId: pkgId,
      businessDate: day1,
      startAt: s2,
      endAt: e2,
      payReservationFee: true,
      now: baseNow,
    });
    pendingPayBookingId = b2.id;
  });

  afterAll(async () => {
    mockState.user = null;
    await resetDbRuntimeForTests();
  });

  it("blocks full-day and partial-day venueHolidays in availability and exposes them in detail", async () => {
    const { db } = await getDbRuntime();

    const fullAvail = await getVenueAvailability(db, venueSlug, fullHolidayDate);
    expect(fullAvail.isClosed).toBe(true);
    expect(fullAvail.holidayReason).toBe("Annual Maintenance");
    expect(fullAvail.packages[0]!.slotStatuses.every((s) => s === "BLOCKED")).toBe(true);

    const partialAvail = await getVenueAvailability(db, venueSlug, partialHolidayDate);
    expect(partialAvail.isClosed).toBe(false);
    expect(partialAvail.holidays).toHaveLength(1);
    const statuses = partialAvail.packages[0]!.slotStatuses;
    // offset 300 (idx 5) & 360 (idx 6) must be BLOCKED; offset 420 (idx 7) remains AVAILABLE
    expect(statuses[5]).toBe("BLOCKED");
    expect(statuses[6]).toBe("BLOCKED");
    expect(statuses[7]).not.toBe("BLOCKED");

    const detail = await getPublicVenueDetail(db, venueSlug);
    expect(detail.holidays.length).toBeGreaterThanOrEqual(2);
    expect(detail.schedules.length).toBeGreaterThanOrEqual(1);
  });

  it("does NOT expose customerId or bookingId in public review endpoints", async () => {
    const { db } = await getDbRuntime();
    const detail = await getPublicVenueDetail(db, venueSlug);
    expect(detail.recentReviews).toHaveLength(1);
    expect(detail.recentReviews[0]).not.toHaveProperty("customerId");
    expect(detail.recentReviews[0]).not.toHaveProperty("bookingId");

    const res = await reviewsGet(
      new Request(`https://bookyourplay.test/api/venues/${venueSlug}/reviews`),
      { params: Promise.resolve({ idOrSlug: venueSlug }) }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Array<Record<string, unknown>> };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).not.toHaveProperty("customerId");
    expect(body.items[0]).not.toHaveProperty("bookingId");
    expect(body.items[0]!.rating).toBe(5);
  });

  it("guards dispute eligibility, prevents duplicates, and enforces ownership on GET", async () => {
    const { db } = await getDbRuntime();

    // PENDING_PAYMENT cannot open a dispute
    await expect(
      openDispute(db, {
        customerId: customerBId,
        bookingId: pendingPayBookingId,
        category: "OTHER",
        description: "Trying to dispute before paying.",
      })
    ).rejects.toMatchObject({ status: 409, code: "INVALID_STATE_TRANSITION" });

    // Customer A opens dispute on completed booking
    mockState.user = {
      id: customerAId,
      phoneE164: "+919000000001",
      email: "ca@byp.test",
      avatarUrl: null,
      authProvider: "BOTH",
      username: "Customer A",
      warningCount: 0,
      freeBookingRestrictedUntil: null,
    };
    const post1 = await disputesPost(
      new Request(
        `https://bookyourplay.test/api/marketplace/bookings/${completedBookingId}/disputes`,
        {
          method: "POST",
          headers: SAME_ORIGIN,
          body: JSON.stringify({
            category: "AMOUNT_MISMATCH",
            description: "Receipt amount does not match cash paid.",
          }),
        }
      ),
      { params: Promise.resolve({ id: completedBookingId }) }
    );
    expect(post1.status).toBe(201);
    const post1Body = (await post1.json()) as { dispute: Record<string, unknown> };
    expect(post1Body.dispute).not.toHaveProperty("ownerId");
    expect(post1Body.dispute).not.toHaveProperty("venueId");
    expect(post1Body.dispute).not.toHaveProperty("customerId");
    expect(post1Body.dispute).not.toHaveProperty("resolvedBySuperAdminId");

    // Duplicate open dispute blocked with 409
    const post2 = await disputesPost(
      new Request(
        `https://bookyourplay.test/api/marketplace/bookings/${completedBookingId}/disputes`,
        {
          method: "POST",
          headers: SAME_ORIGIN,
          body: JSON.stringify({
            category: "RECEIPT_ERROR",
            description: "Second duplicate dispute attempt.",
          }),
        }
      ),
      { params: Promise.resolve({ id: completedBookingId }) }
    );
    expect(post2.status).toBe(409);
    expect((await post2.json()).code).toBe("DISPUTE_ALREADY_OPEN");

    // Owner (customer A) reads dispute cleanly without internal fields
    const getA = await disputesGet(
      new Request(
        `https://bookyourplay.test/api/marketplace/bookings/${completedBookingId}/disputes`
      ),
      { params: Promise.resolve({ id: completedBookingId }) }
    );
    expect(getA.status).toBe(200);
    const getABody = (await getA.json()) as { items: Array<Record<string, unknown>> };
    expect(getABody.items).toHaveLength(1);
    expect(getABody.items[0]!.status).toBe("OPEN");
    expect(getABody.items[0]).not.toHaveProperty("ownerId");
    expect(getABody.items[0]).not.toHaveProperty("resolvedBySuperAdminId");

    // Customer B cannot read Customer A's disputes (anti-enumeration IDOR -> 404)
    mockState.user = {
      id: customerBId,
      phoneE164: "+919000000002",
      email: "cb@byp.test",
      avatarUrl: null,
      authProvider: "BOTH",
      username: "Customer B",
      warningCount: 0,
      freeBookingRestrictedUntil: null,
    };
    const getB = await disputesGet(
      new Request(
        `https://bookyourplay.test/api/marketplace/bookings/${completedBookingId}/disputes`
      ),
      { params: Promise.resolve({ id: completedBookingId }) }
    );
    expect(getB.status).toBe(404);

    // Ensure DB holds exact single dispute and review rows
    const dRows = await db
      .select()
      .from(disputes)
      .where(eq(disputes.bookingId, completedBookingId));
    expect(dRows).toHaveLength(1);
    const rRows = await db
      .select()
      .from(reviews)
      .where(eq(reviews.bookingId, completedBookingId));
    expect(rRows).toHaveLength(1);
  });

  it("enriches GET /api/marketplace/bookings additively and caps pagination limit <= 100", async () => {
    mockState.user = {
      id: customerAId,
      phoneE164: "+919000000001",
      email: "ca@byp.test",
      avatarUrl: null,
      authProvider: "BOTH",
      username: "Customer A",
      warningCount: 0,
      freeBookingRestrictedUntil: null,
    };
    const res = await bookingsGet(
      new Request(
        "https://bookyourplay.test/api/marketplace/bookings?page=1&limit=500"
      )
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      page: number;
      limit: number;
      items: Array<Record<string, unknown>>;
    };
    expect(body.page).toBe(1);
    expect(body.limit).toBe(100);
    expect(body.items).toHaveLength(1);
    const item = body.items[0]!;
    expect(item.venueName).toBe("P3 Customer Turf");
    expect(item.venueTimezone).toBe("Asia/Kolkata");
    expect(item.packageName).toBe("Pitch 1");
    expect(item.hasReceipt).toBe(true);
    expect(item.receiptAckStatus).toBe("DISPUTED");
    expect(item.hasReview).toBe(true);
    expect(typeof item.openDisputeId).toBe("string");
    expect(Array.isArray(item.cancelPolicy)).toBe(true);
    expect(item.qrPayload).toBeNull();
  });

  it("resumes pending payment on existing booking without duplicates and enforces ownership/expiry/state (C-1)", async () => {
    const { db } = await getDbRuntime();

    // Ensure pendingPayBookingId has a future checkoutExpiresAt
    await db
      .update(marketplaceBookings)
      .set({
        status: "PENDING_PAYMENT",
        reservationFeeStatus: "PENDING",
        checkoutExpiresAt: new Date(Date.now() + 10 * 60_000),
      })
      .where(eq(marketplaceBookings.id, pendingPayBookingId));

    const beforeCount = (
      await db
        .select({ id: marketplaceBookings.id })
        .from(marketplaceBookings)
        .where(eq(marketplaceBookings.customerId, customerBId))
    ).length;

    // Wrong customer (Customer A) -> 404 anti-enumeration
    mockState.user = {
      id: customerAId,
      phoneE164: "+919000000001",
      email: "ca@byp.test",
      avatarUrl: null,
      authProvider: "BOTH",
      username: "Customer A",
      warningCount: 0,
      freeBookingRestrictedUntil: null,
    };
    const wrongUserRes = await resumePaymentPost(
      new Request(
        `https://bookyourplay.test/api/marketplace/bookings/${pendingPayBookingId}/resume-payment`,
        { method: "POST", headers: SAME_ORIGIN }
      ),
      { params: Promise.resolve({ id: pendingPayBookingId }) }
    );
    expect(wrongUserRes.status).toBe(404);

    // Valid owner (Customer B) -> 200 with payment session, zero duplicate booking rows
    mockState.user = {
      id: customerBId,
      phoneE164: "+919000000002",
      email: "cb@byp.test",
      avatarUrl: null,
      authProvider: "BOTH",
      username: "Customer B",
      warningCount: 0,
      freeBookingRestrictedUntil: null,
    };
    const okRes = await resumePaymentPost(
      new Request(
        `https://bookyourplay.test/api/marketplace/bookings/${pendingPayBookingId}/resume-payment`,
        { method: "POST", headers: SAME_ORIGIN }
      ),
      { params: Promise.resolve({ id: pendingPayBookingId }) }
    );
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as {
      booking: { id: string; venueTimezone: string };
      payment: { paymentSessionId: string; amountPaise: number };
    };
    expect(okBody.booking.id).toBe(pendingPayBookingId);
    expect(okBody.booking.venueTimezone).toBe("Asia/Kolkata");
    expect(okBody.payment.paymentSessionId).toBeTruthy();
    expect(okBody.payment.amountPaise).toBe(20000);

    const afterCount = (
      await db
        .select({ id: marketplaceBookings.id })
        .from(marketplaceBookings)
        .where(eq(marketplaceBookings.customerId, customerBId))
    ).length;
    expect(afterCount).toBe(beforeCount);

    // Expired hold -> 409 HOLD_EXPIRED
    await db
      .update(marketplaceBookings)
      .set({ checkoutExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(marketplaceBookings.id, pendingPayBookingId));
    const expiredRes = await resumePaymentPost(
      new Request(
        `https://bookyourplay.test/api/marketplace/bookings/${pendingPayBookingId}/resume-payment`,
        { method: "POST", headers: SAME_ORIGIN }
      ),
      { params: Promise.resolve({ id: pendingPayBookingId }) }
    );
    expect(expiredRes.status).toBe(409);
    expect((await expiredRes.json()).code).toBe("HOLD_EXPIRED");

    // Already paid -> 409 ALREADY_PAID
    await db
      .update(marketplaceBookings)
      .set({
        reservationFeeStatus: "PAID",
        checkoutExpiresAt: new Date(Date.now() + 10 * 60_000),
      })
      .where(eq(marketplaceBookings.id, pendingPayBookingId));
    const paidRes = await resumePaymentPost(
      new Request(
        `https://bookyourplay.test/api/marketplace/bookings/${pendingPayBookingId}/resume-payment`,
        { method: "POST", headers: SAME_ORIGIN }
      ),
      { params: Promise.resolve({ id: pendingPayBookingId }) }
    );
    expect(paidRes.status).toBe(409);
    expect((await paidRes.json()).code).toBe("ALREADY_PAID");

    // Invalid state (COMPLETED) -> 409 INVALID_STATE_TRANSITION
    mockState.user = {
      id: customerAId,
      phoneE164: "+919000000001",
      email: "ca@byp.test",
      avatarUrl: null,
      authProvider: "BOTH",
      username: "Customer A",
      warningCount: 0,
      freeBookingRestrictedUntil: null,
    };
    const invalidStateRes = await resumePaymentPost(
      new Request(
        `https://bookyourplay.test/api/marketplace/bookings/${completedBookingId}/resume-payment`,
        { method: "POST", headers: SAME_ORIGIN }
      ),
      { params: Promise.resolve({ id: completedBookingId }) }
    );
    expect(invalidStateRes.status).toBe(409);
    expect((await invalidStateRes.json()).code).toBe("INVALID_STATE_TRANSITION");

    // Restore pendingPayBookingId status so subsequent account deletion test sees it intact
    await db
      .update(marketplaceBookings)
      .set({
        status: "PENDING_PAYMENT",
        reservationFeeStatus: "PENDING",
        checkoutExpiresAt: new Date(Date.now() + 10 * 60_000),
      })
      .where(eq(marketplaceBookings.id, pendingPayBookingId));
  });

  it("blocks overnight slots overlapped by a partial holiday stored on the next calendar date (H-3)", async () => {
    const { db } = await getDbRuntime();
    const overnightBusinessDate = addCalendarDays(todayLocal, 5);
    const nextCalendarDate = addCalendarDays(overnightBusinessDate, 1);
    // Operating window: 05:00 AM (+0) to 01:00 AM next day (+1200).
    // Final slot is 00:00-01:00 on nextCalendarDate (offset 1140..1200).
    const overnightStart = venueLocalMinuteToUtc(
      overnightBusinessDate,
      300 + 1140,
      "Asia/Kolkata"
    );
    const overnightEnd = venueLocalMinuteToUtc(
      overnightBusinessDate,
      300 + 1200,
      "Asia/Kolkata"
    );
    await db.insert(venueHolidays).values({
      venueId,
      holidayDate: nextCalendarDate,
      reason: "Midnight Lighting Check",
      isFullDay: false,
      startAt: overnightStart,
      endAt: overnightEnd,
    });

    const avail = await getVenueAvailability(db, venueSlug, overnightBusinessDate);
    expect(avail.isClosed).toBe(false);
    expect(avail.packages[0]!.slotStatuses[19]).toBe("BLOCKED");
    expect(avail.holidays.some((h) => h.reason === "Midnight Lighting Check")).toBe(
      true
    );

    await expect(
      submitBookingRequest(db, {
        customerId: customerBId,
        venueId,
        packageId: pkgId,
        businessDate: overnightBusinessDate,
        startAt: overnightStart,
        endAt: overnightEnd,
        payReservationFee: false,
      })
    ).rejects.toMatchObject({ status: 409, code: "RESOURCE_CONFLICT" });
  });

  it("clears session cookie on DELETE /api/auth/account only when deletion succeeds", async () => {
    mockState.clearedCookieCount = 0;

    // Customer A has an open dispute -> 409, cookie NOT cleared
    mockState.user = {
      id: customerAId,
      phoneE164: "+919000000001",
      email: "ca@byp.test",
      avatarUrl: null,
      authProvider: "BOTH",
      username: "Customer A",
      warningCount: 0,
      freeBookingRestrictedUntil: null,
    };
    const blocked = await accountDelete(
      new Request("https://bookyourplay.test/api/auth/account", {
        method: "DELETE",
        headers: SAME_ORIGIN,
      })
    );
    expect(blocked.status).toBe(409);
    expect(mockState.clearedCookieCount).toBe(0);

    // Customer C has no bookings/disputes -> 200, cookie cleared
    mockState.user = {
      id: customerCId,
      phoneE164: "+919000000003",
      email: "cc@byp.test",
      avatarUrl: null,
      authProvider: "BOTH",
      username: "Customer C",
      warningCount: 0,
      freeBookingRestrictedUntil: null,
    };
    const ok = await accountDelete(
      new Request("https://bookyourplay.test/api/auth/account", {
        method: "DELETE",
        headers: SAME_ORIGIN,
      })
    );
    expect(ok.status).toBe(200);
    expect(mockState.clearedCookieCount).toBe(1);

    const { db } = await getDbRuntime();
    const [bRow] = await db
      .select({ status: marketplaceBookings.status })
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, completedBookingId));
    expect(bRow!.status).toBe("COMPLETED");
  });
});
