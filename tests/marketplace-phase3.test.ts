import crypto from "node:crypto";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";

process.env.PGLITE_DATA_DIR = "memory://";
process.env.DATABASE_URL = "";
process.env.CASHFREE_MOCK_MODE = "true";

import { getDbRuntime, resetDbRuntimeForTests } from "@/db";
import {
  adminUsers,
  auditLogs,
  roleAssignments,
  users,
  venuePricingRules,
  venueSchedules,
  venues,
} from "@/db/schema";
import {
  createCashfreeOrder,
  reconcileCashfreePaymentCaptured,
  verifyCashfreeWebhookSignature,
} from "@/lib/cashfree";
import {
  approveBookingRequest,
  checkInBooking,
  completeBookingAndRecordCollection,
  submitBookingRequest,
} from "@/lib/marketplace/booking-lifecycle";
import {
  issueMobileTokenPair,
  rotateMobileRefreshToken,
  signAccessJwt,
  tryVerifyBearerFromRequest,
  verifyAccessJwt,
} from "@/lib/marketplace/jwt";
import {
  parseAndVerifyQrPayload,
  signBookingQrPayload,
} from "@/lib/marketplace/qr";
import {
  acknowledgeReceipt,
  getOwnerCommissionBalance,
  openDispute,
  recordOwnerCommissionSettlement,
  resolveDispute,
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

describe("Bookyourplace (BYT) Phase 3 — Receipts, Disputes, Commission, Reviews, QR, JWT & Cashfree", () => {
  let saId = "";
  let ownerUserId = "";
  let otherOwnerUserId = "";
  let staffUserId = "";
  let custId = "";
  let ownerId = "";
  let venueId = "";
  let pkgId = "";
  let completedBookingId = "";
  let secondCompletedId = "";

  const baseNow = new Date("2026-12-26T06:00:00.000Z");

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

    saId = await mkAdmin("p3.sa@byt.test", "SA", "SUPER_ADMIN");
    ownerUserId = await mkAdmin("p3.owner@byt.test", "Owner 1", "OWNER");
    otherOwnerUserId = await mkAdmin("p3.owner2@byt.test", "Owner 2", "OWNER");
    staffUserId = await mkAdmin("p3.staff@byt.test", "Staff 1", "STAFF");

    const sa = { id: saId, role: "SUPER_ADMIN" as const };
    const owner = await createOwnerAccount(db, sa, {
      adminUserId: ownerUserId,
      businessName: "BYT Phase 3 Arena",
      commissionRateBps: 200,
    });
    ownerId = owner.id;
    await createOwnerAccount(db, sa, {
      adminUserId: otherOwnerUserId,
      businessName: "Other Owner",
    });

    const v = await registerVenue(db, sa, {
      ownerId,
      slug: "byt-p3-venue",
      name: "BYT P3 Venue",
      timezone: "Asia/Kolkata",
      reservationFeeMode: "OPTIONAL",
    });
    venueId = v.id;
    await db
      .update(venues)
      .set({ reservationFeeConfig: { type: "FLAT", flatPaise: 20000 } })
      .where(eq(venues.id, venueId));
    await db.insert(venueSchedules).values({
      venueId,
      dayOfWeek: null,
      openMinuteOfDay: 330,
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

    const res = await createVenueResource(db, sa, {
      venueId,
      sportId: cricketSportId,
      code: "G1",
      name: "Ground 1",
    });
    pkgId = (
      await createVenuePackage(db, sa, {
        venueId,
        code: "G1-STD",
        name: "Ground 1",
        resourceIds: [res.id],
      })
    ).id;

    await db.insert(roleAssignments).values({
      adminUserId: staffUserId,
      ownerId,
      venueId,
      role: "STAFF",
      permissions: ["bookings.view", "checkin.qr", "collections.record"],
    });

    const [c] = await db
      .insert(users)
      .values({ phoneE164: "+919400000001", username: "P3Player" })
      .returning();
    custId = c!.id;

    // Create two completed bookings (₹1,000 collected each -> ₹20 commission each = ₹40 total)
    const dateStr = addCalendarDays(formatDateInTimezone(baseNow, "Asia/Kolkata"), 2);
    const makeCompleted = async (startMin: number) => {
      const s = venueLocalMinuteToUtc(dateStr, startMin, "Asia/Kolkata");
      const e = venueLocalMinuteToUtc(dateStr, startMin + 60, "Asia/Kolkata");
      const req = await submitBookingRequest(db, {
        customerId: custId,
        venueId,
        packageId: pkgId,
        businessDate: dateStr,
        startAt: s,
        endAt: e,
        payReservationFee: false,
        now: baseNow,
      });
      await approveBookingRequest(
        db,
        { id: ownerUserId, role: "OWNER" },
        { bookingId: req.booking.id, now: baseNow }
      );
      await checkInBooking(
        db,
        { id: staffUserId, role: "STAFF" },
        { bookingId: req.booking.id, now: s }
      );
      await completeBookingAndRecordCollection(
        db,
        { id: staffUserId, role: "STAFF" },
        {
          bookingId: req.booking.id,
          actualCollectedPaise: 100000, // ₹1,000
          collectionMethod: "CASH",
          now: e,
        }
      );
      return req.booking.id;
    };

    completedBookingId = await makeCompleted(600);
    secondCompletedId = await makeCompleted(720);
  });

  afterAll(async () => {
    await resetDbRuntimeForTests();
  });

  it("acknowledges receipt ('Everything correct') and handles disputes + Super Admin resolution + audit trail", async () => {
    const { db } = await getDbRuntime();

    // Booking 1: Everything correct
    const ack = await acknowledgeReceipt(db, {
      customerId: custId,
      bookingId: completedBookingId,
    });
    expect(ack.customerAckStatus).toBe("ACKNOWLEDGED");

    // Booking 2: Report a problem -> Dispute
    const opened = await openDispute(db, {
      customerId: custId,
      bookingId: secondCompletedId,
      category: "AMOUNT_MISMATCH",
      description: "Receipt shows cash ₹1000 but I received a ₹900 discount verbally.",
    });
    expect(opened.dispute.status).toBe("OPEN");
    expect(opened.notifyOwnerId).toBe(ownerId);
    expect(opened.notifySuperAdmin).toBe(true);

    // Owner CANNOT resolve their own dispute (Super Admin only!)
    await expect(
      resolveDispute(
        db,
        { id: ownerUserId, role: "OWNER" },
        {
          disputeId: opened.dispute.id,
          outcome: "RESOLVED_NO_ADJUSTMENT",
          resolutionNote: "Attempted owner self-resolve",
        }
      )
    ).rejects.toThrow(/Super Admin/i);

    // Super Admin resolves with ₹100 adjustment + -₹2 (-200 paise) commission adjustment
    const resolved = await resolveDispute(
      db,
      { id: saId, role: "SUPER_ADMIN" },
      {
        disputeId: opened.dispute.id,
        outcome: "RESOLVED_ADJUSTED",
        resolutionNote: "Verified venue discount; adjusted ledger & commission.",
        financialAdjustmentPaise: 10000,
        commissionAdjustmentPaise: -200,
      }
    );
    expect(resolved.status).toBe("RESOLVED_ADJUSTED");

    const logs = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityId, opened.dispute.id));
    expect(logs.some((l) => l.action === "DISPUTE_OPENED")).toBe(true);
    expect(logs.some((l) => l.action === "DISPUTE_RESOLVED")).toBe(true);
  });

  it("reconciles running owner commission balance and enforces cross-owner denial", async () => {
    const { db } = await getDbRuntime();

    // Cross-owner blocked
    await expect(
      getOwnerCommissionBalance(db, { id: otherOwnerUserId, role: "OWNER" }, ownerId)
    ).rejects.toThrow(/Cross-owner/i);

    // Accrued ₹20 + ₹20 = ₹40 (4000 paise); dispute adj = -₹2 (-200 paise) => due ₹38 (3800 paise)
    const before = await getOwnerCommissionBalance(
      db,
      { id: ownerUserId, role: "OWNER" },
      ownerId
    );
    expect(before.accruedPaise).toBe(4000);
    expect(before.adjustmentsPaise).toBe(-200);
    expect(before.balanceDuePaise).toBe(3800);

    // Super Admin records periodic ₹20 settlement
    await recordOwnerCommissionSettlement(
      db,
      { id: saId, role: "SUPER_ADMIN" },
      { ownerId, amountPaise: 2000, referenceNote: "NEFT settlement batch #1" }
    );
    const after = await getOwnerCommissionBalance(
      db,
      { id: ownerUserId, role: "OWNER" },
      ownerId
    );
    expect(after.settledPaise).toBe(2000);
    expect(after.balanceDuePaise).toBe(1800);
  });

  it("enforces verified reviews ONLY after completed & paid bookings and updates venue rating", async () => {
    const { db } = await getDbRuntime();
    const dateStr = addCalendarDays(formatDateInTimezone(baseNow, "Asia/Kolkata"), 4);

    // Pending booking -> review blocked
    const pending = await submitBookingRequest(db, {
      customerId: custId,
      venueId,
      packageId: pkgId,
      businessDate: dateStr,
      startAt: venueLocalMinuteToUtc(dateStr, 600, "Asia/Kolkata"),
      endAt: venueLocalMinuteToUtc(dateStr, 660, "Asia/Kolkata"),
      payReservationFee: false,
      now: baseNow,
    });
    await expect(
      submitVerifiedReview(db, {
        customerId: custId,
        bookingId: pending.booking.id,
        rating: 5,
        comment: "Trying to review early",
      })
    ).rejects.toThrow(/completed and paid/i);

    // Eligible bookings update rating cleanly (5 & 4 => avg 4.50, count 2)
    await submitVerifiedReview(db, {
      customerId: custId,
      bookingId: completedBookingId,
      rating: 5,
      comment: "Great pitch!",
    });
    await submitVerifiedReview(db, {
      customerId: custId,
      bookingId: secondCompletedId,
      rating: 4,
      comment: "Good lights.",
    });

    // Duplicate review blocked
    await expect(
      submitVerifiedReview(db, {
        customerId: custId,
        bookingId: completedBookingId,
        rating: 1,
        comment: "Duplicate!",
      })
    ).rejects.toThrow(/already submitted/i);

    const [v] = await db.select().from(venues).where(eq(venues.id, venueId));
    expect(v!.ratingCount).toBe(2);
    expect(v!.ratingAvg).toBe("4.50");
  });

  it("signs and verifies zero-PII QR payloads and rejects tampered or URL inputs", () => {
    const payload = signBookingQrPayload("BYT-261226-A1B2");
    expect(payload.startsWith("BYT1:BYT-261226-A1B2:")).toBe(true);

    const ok = parseAndVerifyQrPayload(payload);
    expect(ok).toEqual({ valid: true, bookingCode: "BYT-261226-A1B2" });

    expect(parseAndVerifyQrPayload(`${payload.slice(0, -1)}Z`).valid).toBe(false);
    expect(parseAndVerifyQrPayload("https://evil.example/phish").valid).toBe(false);
  });

  it("issues 15m JWTs, rotates refresh tokens, detects token REUSE, and blocks web-only roles on mobile", async () => {
    const { db } = await getDbRuntime();

    // Web-only roles blocked
    await expect(
      issueMobileTokenPair(db, { subjectId: saId, role: "SUPER_ADMIN" })
    ).rejects.toThrow(/Web Portal/i);
    await expect(
      issueMobileTokenPair(db, { subjectId: ownerUserId, role: "OWNER" })
    ).rejects.toThrow(/Web Portal/i);

    // Customer login -> 15m access + 90d refresh
    const pair1 = await issueMobileTokenPair(db, {
      subjectId: custId,
      role: "CUSTOMER",
      deviceName: "Pixel Test",
    });
    const claims = await verifyAccessJwt(pair1.accessToken);
    expect(claims.sub).toBe(custId);
    expect(claims.role).toBe("CUSTOMER");

    // Expired token rejected
    const expired = await signAccessJwt({
      subjectId: custId,
      role: "CUSTOMER",
      familyId: pair1.familyId,
      now: new Date(Date.now() - 20 * 60_000),
    });
    await expect(verifyAccessJwt(expired.token)).rejects.toThrow(/expired/i);

    // Malformed Bearer header throws strictly (never falls back to cookies)
    await expect(
      tryVerifyBearerFromRequest(
        new Request("https://api.example/x", {
          headers: { Authorization: "Bearer not-a-jwt" },
        })
      )
    ).rejects.toThrow();

    // Rotation succeeds and produces new refresh token
    const pair2 = await rotateMobileRefreshToken(db, {
      refreshToken: pair1.refreshToken,
    });
    expect(pair2.refreshToken).not.toBe(pair1.refreshToken);

    // Reusing OLD rotated refresh token triggers REFRESH_REUSED & revokes ENTIRE family!
    await expect(
      rotateMobileRefreshToken(db, { refreshToken: pair1.refreshToken })
    ).rejects.toThrow(/reuse detected/i);

    // Even the newer pair2 refresh token is now revoked!
    await expect(
      rotateMobileRefreshToken(db, { refreshToken: pair2.refreshToken })
    ).rejects.toThrow(/revoked/i);

    // Staff gets 12h shift refresh token
    const staffPair = await issueMobileTokenPair(db, {
      subjectId: staffUserId,
      role: "STAFF",
      now: baseNow,
    });
    const staffHours =
      (staffPair.refreshTokenExpiresAt.getTime() - baseNow.getTime()) / 3_600_000;
    expect(staffHours).toBe(12);
  });

  it("verifies Cashfree webhook HMAC signatures & timestamp skew and never auto-approves on capture", async () => {
    const { db } = await getDbRuntime();
    const secret = "test-cf-webhook-secret-123";
    const now = new Date("2026-12-26T10:00:00.000Z");
    const ts = String(Math.floor(now.getTime() / 1000));
    const body = JSON.stringify({ event: "PAYMENT_SUCCESS_WEBHOOK", orderId: "ord_1" });
    const sig = crypto
      .createHmac("sha256", secret)
      .update(`${ts}${body}`)
      .digest("base64");

    expect(
      verifyCashfreeWebhookSignature({
        rawBody: body,
        timestampHeader: ts,
        signatureHeader: sig,
        secretOverride: secret,
        now,
      })
    ).toBe(true);

    // Tampered signature rejected
    expect(
      verifyCashfreeWebhookSignature({
        rawBody: body,
        timestampHeader: ts,
        signatureHeader: "bad-sig",
        secretOverride: secret,
        now,
      })
    ).toBe(false);

    // Stale timestamp (> 5 min old) rejected
    expect(
      verifyCashfreeWebhookSignature({
        rawBody: body,
        timestampHeader: String(Math.floor(now.getTime() / 1000) - 600),
        signatureHeader: sig,
        secretOverride: secret,
        now,
      })
    ).toBe(false);

    // Mock order creation returns session ID in dev mock mode
    const order = await createCashfreeOrder({
      orderId: "BYT-TEST-CF-1",
      amountPaise: 20000,
      customerId: custId,
      customerPhone: "+919400000001",
    });
    expect(order.mock).toBe(true);
    expect(order.paymentSessionId.startsWith("session_mock_")).toBe(true);

    // Reconciliation moves PENDING_PAYMENT -> PENDING_APPROVAL (NEVER APPROVED!)
    const dateStr = addCalendarDays(formatDateInTimezone(baseNow, "Asia/Kolkata"), 5);
    const req = await submitBookingRequest(db, {
      customerId: custId,
      venueId,
      packageId: pkgId,
      businessDate: dateStr,
      startAt: venueLocalMinuteToUtc(dateStr, 600, "Asia/Kolkata"),
      endAt: venueLocalMinuteToUtc(dateStr, 660, "Asia/Kolkata"),
      payReservationFee: true,
      now: baseNow,
    });
    const rec = await reconcileCashfreePaymentCaptured(db, {
      bookingId: req.booking.id,
      paidAmountPaise: 20000,
      cfPaymentId: "cf_p3_001",
      now: baseNow,
    });
    expect(rec.outcome).toBe("MOVED_TO_PENDING_APPROVAL");
    expect(rec.booking.status).toBe("PENDING_APPROVAL");
    expect(rec.booking.approvedAt).toBeNull();
  });
});
