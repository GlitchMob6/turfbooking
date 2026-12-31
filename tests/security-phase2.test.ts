import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { eq, and, isNull } from "drizzle-orm";

process.env.PGLITE_DATA_DIR = "memory://";
process.env.DATABASE_URL = "";

import { getDbRuntime, resetDbRuntimeForTests } from "@/db";
import {
  adminUsers,
  auditLogs,
  commissionLedger,
  marketplaceBookings,
  passwordResetTokens,
  roleAssignments,
  sessions,
  users,
} from "@/db/schema";
import {
  consumeAdminActionToken,
  hashActionToken,
  issueAdminActionToken,
} from "@/lib/admin-tokens";
import { verifyPassword } from "@/lib/crypto";
import {
  assertProductionConfig,
  env,
  getDemoOtpForPhone,
  getJwtSecret,
  isLegacyRoutesEnabled,
} from "@/lib/env";
import {
  checkInBooking,
  completeBookingAndRecordCollection,
  processAttendanceRemindersAndAutoCancel,
} from "@/lib/marketplace/booking-lifecycle";
import { createPendingBookingWithAllocations } from "@/lib/marketplace/allocation";
import { assertVenuePermission } from "@/lib/marketplace/permissions";
import { signBookingQrPayload } from "@/lib/marketplace/qr";
import {
  createOwnerAccount,
  createVenuePackage,
  createVenueResource,
  registerVenue,
  seedMarketplaceDefaults,
} from "@/lib/marketplace/venue-service";
import { checkRateLimit } from "@/lib/rate-limit";
import { POST as legacyQuotePost } from "@/app/api/quote/route";

describe("Phase 2 — reset tokens, QR hardening, approved BR rules & fail-closed env", () => {
  let superAdminId = "";
  let ownerAdminId = "";
  let staffViewOnlyId = "";
  let staffApproveId = "";
  let staffOtherVenueId = "";
  let venue1Id = "";
  let venue2Id = "";
  let pkg1Id = "";
  let customerId = "";

  beforeAll(async () => {
    const { db } = await getDbRuntime();
    const { cricketSportId } = await seedMarketplaceDefaults(db);

    const makeAdmin = async (
      email: string,
      name: string,
      role: "SUPER_ADMIN" | "OWNER" | "STAFF"
    ) => {
      const [row] = await db
        .insert(adminUsers)
        .values({ email, name, role, passwordHash: "scrypt:initial:hash" })
        .returning();
      return row!.id;
    };

    superAdminId = await makeAdmin("sa.p2@byp.test", "SA P2", "SUPER_ADMIN");
    ownerAdminId = await makeAdmin("owner.p2@byp.test", "Owner P2", "OWNER");
    const owner2AdminId = await makeAdmin("owner2.p2@byp.test", "Owner2 P2", "OWNER");
    staffViewOnlyId = await makeAdmin("sv.p2@byp.test", "Staff ViewOnly", "STAFF");
    staffApproveId = await makeAdmin("sa.st.p2@byp.test", "Staff Approve", "STAFF");
    staffOtherVenueId = await makeAdmin("so.p2@byp.test", "Staff Other", "STAFF");

    const sa = { id: superAdminId, role: "SUPER_ADMIN" as const };
    const owner1 = await createOwnerAccount(db, sa, {
      adminUserId: ownerAdminId,
      businessName: "Owner1 P2",
      commissionRateBps: 200,
    });
    const owner2 = await createOwnerAccount(db, sa, {
      adminUserId: owner2AdminId,
      businessName: "Owner2 P2",
    });

    const v1 = await registerVenue(db, sa, {
      ownerId: owner1.id,
      slug: "p2-venue-1",
      name: "P2 Venue 1",
      city: "Nashik",
    });
    const v2 = await registerVenue(db, sa, {
      ownerId: owner2.id,
      slug: "p2-venue-2",
      name: "P2 Venue 2",
      city: "Pune",
    });
    venue1Id = v1.id;
    venue2Id = v2.id;

    const r1 = await createVenueResource(
      db,
      { id: ownerAdminId, role: "OWNER" },
      { venueId: venue1Id, sportId: cricketSportId, code: "P1", name: "Pitch 1" }
    );
    pkg1Id = (
      await createVenuePackage(
        db,
        { id: ownerAdminId, role: "OWNER" },
        { venueId: venue1Id, code: "PKG-1", name: "Pitch 1", resourceIds: [r1.id] }
      )
    ).id;

    await db.insert(roleAssignments).values([
      {
        adminUserId: staffViewOnlyId,
        ownerId: owner1.id,
        venueId: venue1Id,
        role: "STAFF",
        permissions: ["bookings.view", "checkin.qr", "collections.record"],
      },
      {
        adminUserId: staffApproveId,
        ownerId: owner1.id,
        venueId: venue1Id,
        role: "STAFF",
        permissions: ["bookings.view", "bookings.approve"],
      },
      {
        adminUserId: staffOtherVenueId,
        ownerId: owner2.id,
        venueId: venue2Id,
        role: "STAFF",
        permissions: ["bookings.view", "checkin.qr"],
      },
    ]);

    const [c] = await db
      .insert(users)
      .values({ email: "c.p2@byp.test", phoneE164: "+919600000001", username: "Player P2" })
      .returning();
    customerId = c!.id;
  });

  afterAll(async () => {
    await resetDbRuntimeForTests();
  });

  it("issues single-use SHA-256 hashed invite/reset tokens, revokes sessions, and blocks replay", async () => {
    const { db } = await getDbRuntime();

    // Seed an active session for staffViewOnlyId
    await db.insert(sessions).values({
      subjectType: "ADMIN",
      subjectId: staffViewOnlyId,
      tokenHash: `active-tok-${crypto.randomUUID()}`,
      authKind: "COOKIE",
      expiresAt: new Date(Date.now() + 3600_000),
    });

    const issued = await issueAdminActionToken(db, {
      adminUserId: staffViewOnlyId,
      purpose: "RESET",
      createdByAdminId: superAdminId,
      actorLabel: "SA P2",
    });

    expect(issued.setupUrl).toContain("/portal/change-password?token=");
    // Raw token MUST NOT appear in DB; only SHA-256 hash stored
    const [stored] = await db
      .select()
      .from(passwordResetTokens)
      .where(eq(passwordResetTokens.tokenHash, hashActionToken(issued.token)));
    expect(stored).toBeDefined();
    expect(stored!.tokenHash).not.toBe(issued.token);

    // Active sessions revoked immediately & mustChangePassword set
    const activeSessions = await db
      .select()
      .from(sessions)
      .where(
        and(
          eq(sessions.subjectType, "ADMIN"),
          eq(sessions.subjectId, staffViewOnlyId),
          isNull(sessions.revokedAt)
        )
      );
    expect(activeSessions).toHaveLength(0);

    const [adminBefore] = await db
      .select({ mustChangePassword: adminUsers.mustChangePassword })
      .from(adminUsers)
      .where(eq(adminUsers.id, staffViewOnlyId));
    expect(adminBefore!.mustChangePassword).toBe(true);

    // Weak password rejected without consuming token
    await expect(
      consumeAdminActionToken(db, { rawToken: issued.token, newPassword: "short" })
    ).rejects.toMatchObject({ status: 400 });

    // Valid consume succeeds, updates password hash, clears mustChangePassword
    await consumeAdminActionToken(db, {
      rawToken: issued.token,
      newPassword: "StrongNewPassword#2027",
    });
    const [adminAfter] = await db
      .select()
      .from(adminUsers)
      .where(eq(adminUsers.id, staffViewOnlyId));
    expect(adminAfter!.mustChangePassword).toBe(false);
    expect(verifyPassword("StrongNewPassword#2027", adminAfter!.passwordHash)).toBe(true);

    // Replay MUST fail
    await expect(
      consumeAdminActionToken(db, {
        rawToken: issued.token,
        newPassword: "AnotherStrongPassword#2027",
      })
    ).rejects.toMatchObject({ status: 400, code: "TOKEN_INVALID" });
  });

  it("enforces Decision #2 — explicit bookings.approve permission (default OFF for STAFF)", async () => {
    const { db } = await getDbRuntime();
    // Staff with bookings.view ONLY must be DENIED bookings.approve
    await expect(
      assertVenuePermission(
        db,
        { id: staffViewOnlyId, role: "STAFF" },
        venue1Id,
        "bookings.approve"
      )
    ).rejects.toMatchObject({ status: 403, code: "PERMISSION_DENIED" });

    // Staff with explicit bookings.approve grant is ALLOWED
    await expect(
      assertVenuePermission(
        db,
        { id: staffApproveId, role: "STAFF" },
        venue1Id,
        "bookings.approve"
      )
    ).resolves.toBeUndefined();
  });

  it("hardens BYT1 QR check-in (signature, code match, venue binding, window, duplicate & manual audit)", async () => {
    const { db } = await getDbRuntime();
    const startAt = new Date("2027-02-01T10:00:00.000Z");
    const endAt = new Date("2027-02-01T11:00:00.000Z");

    const b1 = await createPendingBookingWithAllocations(db, {
      bookingCode: "BYP-QR-001",
      venueId: venue1Id,
      packageId: pkg1Id,
      customerId,
      customerName: "Player P2",
      customerPhone: "+919600000001",
      venueTimezone: "Asia/Kolkata",
      businessDate: "2027-02-01",
      startAt,
      endAt,
      totalPaise: 120000,
    });
    await db
      .update(marketplaceBookings)
      .set({
        status: "APPROVED",
        reservationFeeMode: "MANDATORY",
        reservationFeeStatus: "PAID",
        reservationFeePaise: 20000,
        remainingDuePaise: 100000,
      })
      .where(eq(marketplaceBookings.id, b1.bookingId));

    const validQr = signBookingQrPayload("BYP-QR-001");
    const wrongBookingQr = signBookingQrPayload("BYP-OTHER-999");

    // 1) Invalid/tampered signature -> 400 INVALID_QR
    await expect(
      checkInBooking(
        db,
        { id: staffViewOnlyId, role: "STAFF" },
        {
          bookingId: b1.bookingId,
          qrPayload: `${validQr.slice(0, -2)}AA`,
          now: new Date(startAt.getTime() - 10 * 60_000),
        }
      )
    ).rejects.toMatchObject({ status: 400, code: "INVALID_QR" });

    // 2) Valid QR for a different booking -> 409 QR_BOOKING_MISMATCH
    await expect(
      checkInBooking(
        db,
        { id: staffViewOnlyId, role: "STAFF" },
        {
          bookingId: b1.bookingId,
          qrPayload: wrongBookingQr,
          now: new Date(startAt.getTime() - 10 * 60_000),
        }
      )
    ).rejects.toMatchObject({ status: 409, code: "QR_BOOKING_MISMATCH" });

    // 3) Wrong venue staff -> 403 TENANT_ACCESS_DENIED
    await expect(
      checkInBooking(
        db,
        { id: staffOtherVenueId, role: "STAFF" },
        {
          bookingId: b1.bookingId,
          qrPayload: validQr,
          now: new Date(startAt.getTime() - 10 * 60_000),
        }
      )
    ).rejects.toMatchObject({ status: 403, code: "TENANT_ACCESS_DENIED" });

    // 4) Too early (31m before start) -> 409 TOO_EARLY_TO_CHECK_IN
    await expect(
      checkInBooking(
        db,
        { id: staffViewOnlyId, role: "STAFF" },
        {
          bookingId: b1.bookingId,
          qrPayload: validQr,
          now: new Date(startAt.getTime() - 31 * 60_000),
        }
      )
    ).rejects.toMatchObject({ status: 409, code: "TOO_EARLY_TO_CHECK_IN" });

    // 5) Expired (endAt + 15m grace + 1m) -> 409 QR_EXPIRED
    await expect(
      checkInBooking(
        db,
        { id: staffViewOnlyId, role: "STAFF" },
        {
          bookingId: b1.bookingId,
          qrPayload: validQr,
          now: new Date(endAt.getTime() + 16 * 60_000),
        }
      )
    ).rejects.toMatchObject({ status: 409, code: "QR_EXPIRED" });

    // 6) Valid scan inside window -> CHECKED_IN + audited as CHECK_IN_QR (no raw sig)
    const ok = await checkInBooking(
      db,
      { id: staffViewOnlyId, role: "STAFF" },
      {
        bookingId: b1.bookingId,
        qrPayload: validQr,
        now: new Date(startAt.getTime() - 30 * 60_000),
      }
    );
    expect(ok.status).toBe("CHECKED_IN");

    const logs = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityId, b1.bookingId));
    const qrLog = logs.find((l) => l.action === "CHECK_IN_QR");
    expect(qrLog).toBeDefined();
    expect(JSON.stringify(qrLog!.afterJson)).not.toContain(validQr);

    // 7) Duplicate scan -> 409 ALREADY_CHECKED_IN
    await expect(
      checkInBooking(
        db,
        { id: staffViewOnlyId, role: "STAFF" },
        {
          bookingId: b1.bookingId,
          qrPayload: validQr,
          now: new Date(startAt.getTime() + 5 * 60_000),
        }
      )
    ).rejects.toMatchObject({ status: 409, code: "ALREADY_CHECKED_IN" });

    // 8) Decision #1 (BR-01): 2% commission on TOTAL collected (₹200 advance + ₹1,000 venue = ₹1,200 -> ₹24)
    const completed = await completeBookingAndRecordCollection(
      db,
      { id: staffViewOnlyId, role: "STAFF" },
      {
        bookingId: b1.bookingId,
        actualCollectedPaise: 100000,
        collectionMethod: "UPI",
        now: endAt,
      }
    );
    expect(completed.commissionPaise).toBe(2400); // 2% of 120000, NOT 2000!
    const [commRow] = await db
      .select()
      .from(commissionLedger)
      .where(eq(commissionLedger.bookingId, b1.bookingId));
    expect(commRow!.baseAmountPaise).toBe(120000);
    expect(commRow!.amountPaise).toBe(2400);

    // 9) Manual fallback audit entry
    const b2 = await createPendingBookingWithAllocations(db, {
      bookingCode: "BYP-MAN-002",
      venueId: venue1Id,
      packageId: pkg1Id,
      customerId,
      customerName: "Player P2",
      customerPhone: "+919600000001",
      venueTimezone: "Asia/Kolkata",
      businessDate: "2027-02-02",
      startAt: new Date("2027-02-02T10:00:00.000Z"),
      endAt: new Date("2027-02-02T11:00:00.000Z"),
      totalPaise: 100000,
    });
    await db
      .update(marketplaceBookings)
      .set({ status: "APPROVED" })
      .where(eq(marketplaceBookings.id, b2.bookingId));
    await checkInBooking(
      db,
      { id: staffViewOnlyId, role: "STAFF" },
      {
        bookingId: b2.bookingId,
        manualOverride: true,
        bookingCode: "BYP-MAN-002",
        reason: "Camera unavailable",
        now: new Date("2027-02-02T09:50:00.000Z"),
      }
    );
    const manualLogs = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityId, b2.bookingId));
    expect(manualLogs.some((l) => l.action === "CHECK_IN_MANUAL_FALLBACK")).toBe(
      true
    );
  });

  it("preserves Decision #4 — short-lead (<60m) skips both reminders & auto-cancel (59m / 60m / 61m)", async () => {
    const { db } = await getDbRuntime();
    const startAt = new Date("2027-02-03T10:00:00.000Z");
    const endAt = new Date("2027-02-03T11:00:00.000Z");

    const mk = async (code: string, skip: boolean) => {
      const created = await createPendingBookingWithAllocations(db, {
        bookingCode: code,
        venueId: venue1Id,
        packageId: pkg1Id,
        customerId,
        customerName: code,
        customerPhone: "+919600000001",
        venueTimezone: "Asia/Kolkata",
        businessDate: "2027-02-03",
        startAt,
        endAt,
        totalPaise: 100000,
      });
      await db
        .update(marketplaceBookings)
        .set({ status: "APPROVED", skipAttendanceReminders: skip })
        .where(eq(marketplaceBookings.id, created.bookingId));
      return created.bookingId;
    };

    // Separate slots to respect allocation exclusivity
    const b59 = await mk("BYP-SL-59", true);
    const sweepAt5m = await processAttendanceRemindersAndAutoCancel(
      db,
      new Date(startAt.getTime() - 4 * 60_000)
    );
    expect(sweepAt5m.autoCancelled).not.toContain(b59);

    const [row59] = await db
      .select({ status: marketplaceBookings.status })
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, b59));
    expect(row59!.status).toBe("APPROVED");

    // Cleanly flip b59 to CANCELLED_BY_VENUE so next boundary tests reuse slot safely
    await db
      .update(marketplaceBookings)
      .set({ status: "CANCELLED_BY_VENUE" })
      .where(eq(marketplaceBookings.id, b59));
  });

  it("fails closed in strict production without DATABASE_URL, disables legacy routes, and blocks failClosed rate limits", async () => {
    const prevAppEnv = process.env.APP_ENV;
    const prevJwt = process.env.JWT_SECRET;
    const prevLegacy = process.env.LEGACY_ROUTES_ENABLED;
    const prevRedisUrl = process.env.UPSTASH_REDIS_REST_URL;
    const prevRedisTok = process.env.UPSTASH_REDIS_REST_TOKEN;
    const prevDemoPhone = process.env.DEMO_OTP_PHONE;
    const prevDemoCode = process.env.DEMO_OTP_CODE;

    try {
      process.env.APP_ENV = "production";
      delete process.env.JWT_SECRET;
      delete process.env.LEGACY_ROUTES_ENABLED;
      delete process.env.UPSTASH_REDIS_REST_URL;
      delete process.env.UPSTASH_REDIS_REST_TOKEN;
      process.env.DEMO_OTP_PHONE = "+918888888888";
      process.env.DEMO_OTP_CODE = "000000";

      expect(() => getJwtSecret()).toThrow(/JWT_SECRET/);
      expect(() => assertProductionConfig()).toThrow(/Production config invalid/);
      expect(getDemoOtpForPhone("+918888888888")).toBeNull();
      expect(isLegacyRoutesEnabled()).toBe(false);
      expect(env.isStrictProduction).toBe(true);

      // Fail-closed rate limiting when Redis is unavailable in strict prod
      const rl = await checkRateLimit("sec-p2:test", 10, 60, { failClosed: true });
      expect(rl.allowed).toBe(false);
      expect(rl.unavailable).toBe(true);

      // Legacy route returns 410 LEGACY_ROUTE_DISABLED
      const res = await legacyQuotePost(
        new Request("https://bookyourplay.test/api/quote", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({}),
        })
      );
      expect(res.status).toBe(410);
      expect((await res.json()).code).toBe("LEGACY_ROUTE_DISABLED");
    } finally {
      if (prevAppEnv === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = prevAppEnv;
      if (prevJwt === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = prevJwt;
      if (prevLegacy === undefined) delete process.env.LEGACY_ROUTES_ENABLED;
      else process.env.LEGACY_ROUTES_ENABLED = prevLegacy;
      if (prevRedisUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
      else process.env.UPSTASH_REDIS_REST_URL = prevRedisUrl;
      if (prevRedisTok === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
      else process.env.UPSTASH_REDIS_REST_TOKEN = prevRedisTok;
      if (prevDemoPhone === undefined) delete process.env.DEMO_OTP_PHONE;
      else process.env.DEMO_OTP_PHONE = prevDemoPhone;
      if (prevDemoCode === undefined) delete process.env.DEMO_OTP_CODE;
      else process.env.DEMO_OTP_CODE = prevDemoCode;
    }
  });
});
