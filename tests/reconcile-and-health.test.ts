import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";

process.env.PGLITE_DATA_DIR = "memory://";
process.env.DATABASE_URL = "";

import { getDbRuntime, resetDbRuntimeForTests } from "@/db";
import {
  adminUsers,
  marketplaceBookings,
  refundAttempts,
  users,
} from "@/db/schema";
import { redactValue } from "@/lib/logger";
import {
  checkInBooking,
  completeBookingAndRecordCollection,
} from "@/lib/marketplace/booking-lifecycle";
import { createPendingBookingWithAllocations } from "@/lib/marketplace/allocation";
import {
  createOwnerAccount,
  createVenuePackage,
  createVenueResource,
  registerVenue,
  seedMarketplaceDefaults,
} from "@/lib/marketplace/venue-service";
import { GET as healthGet } from "@/app/api/health/route";
import { GET as readyGet } from "@/app/api/ready/route";
import { reconcileLedgers } from "../scripts/reconcile-ledger";

describe("Phase 10 — redacted logger, health/ready & ledger reconciliation", () => {
  let ownerAdminId = "";
  let venueId = "";
  let pkgId = "";
  let customerId = "";

  beforeAll(async () => {
    const { db } = await getDbRuntime();
    const { cricketSportId } = await seedMarketplaceDefaults(db);

    const [sa] = await db
      .insert(adminUsers)
      .values({
        email: "sa.p10@byp.test",
        name: "SA P10",
        role: "SUPER_ADMIN",
        passwordHash: "scrypt:test:hash",
      })
      .returning();
    const [oa] = await db
      .insert(adminUsers)
      .values({
        email: "oa.p10@byp.test",
        name: "OA P10",
        role: "OWNER",
        passwordHash: "scrypt:test:hash",
      })
      .returning();
    ownerAdminId = oa!.id;
    const owner = await createOwnerAccount(
      db,
      { id: sa!.id, role: "SUPER_ADMIN" },
      { adminUserId: ownerAdminId, businessName: "P10 Arena", commissionRateBps: 200 }
    );
    const venue = await registerVenue(
      db,
      { id: sa!.id, role: "SUPER_ADMIN" },
      { ownerId: owner.id, slug: "p10-venue", name: "P10 Venue", city: "Nashik" }
    );
    venueId = venue.id;
    const r = await createVenueResource(
      db,
      { id: ownerAdminId, role: "OWNER" },
      { venueId, sportId: cricketSportId, code: "G1", name: "Ground 1" }
    );
    pkgId = (
      await createVenuePackage(
        db,
        { id: ownerAdminId, role: "OWNER" },
        { venueId, code: "PKG-G1", name: "Ground 1", resourceIds: [r.id] }
      )
    ).id;
    const [c] = await db
      .insert(users)
      .values({ email: "c.p10@byp.test", phoneE164: "+919400000001", username: "Player P10" })
      .returning();
    customerId = c!.id;
  });

  afterAll(async () => {
    await resetDbRuntimeForTests();
  });

  it("redacts secrets, tokens, QR payloads, emails, and phones in structured logs", () => {
    const clean = redactValue({
      action: "LOGIN",
      password: "super-secret-password",
      accessToken: "eyJ.secret.jwt",
      qrPayload: "BYT1:BYP-1234:abcdef123456",
      email: "user@example.com",
      phone: "+919876543210",
      nested: { otpCode: "123456", ok: true },
    }) as Record<string, unknown>;

    expect(clean.action).toBe("LOGIN");
    expect(clean.password).toBe("[REDACTED]");
    expect(clean.accessToken).toBe("[REDACTED]");
    expect(clean.qrPayload).toBe("[REDACTED]");
    expect(clean.email).toBe("[REDACTED]");
    expect(clean.phone).toBe("[REDACTED]");
    expect((clean.nested as Record<string, unknown>).otpCode).toBe("[REDACTED]");
    expect((clean.nested as Record<string, unknown>).ok).toBe(true);
    expect(redactValue("BYT1:BYP-1234:abcdef123456")).toBe("[REDACTED_QR]");
  });

  it("separates liveness (/api/health) from readiness (/api/ready) without leaking internal mock flags", async () => {
    const hRes = await healthGet();
    expect(hRes.status).toBe(200);
    const h = (await hRes.json()) as Record<string, unknown>;
    expect(h.status).toBe("ok");
    expect(h).not.toHaveProperty("razorpayMock");
    expect(h).not.toHaveProperty("driver");

    const rRes = await readyGet(new Request("https://bookyourplay.test/api/ready"));
    expect(rRes.status).toBe(200);
    const r = (await rRes.json()) as {
      status: string;
      checks: { database: string; rateLimiter: string };
    };
    expect(r.status).toBe("ready");
    expect(r.checks.database).toBe("ok");
    expect(r).not.toHaveProperty("razorpayMock");
  });

  it("reconciles completed bookings accurately and flags failed exhausted refunds", async () => {
    const { db } = await getDbRuntime();
    const startAt = new Date("2027-04-01T10:00:00.000Z");
    const endAt = new Date("2027-04-01T11:00:00.000Z");
    const created = await createPendingBookingWithAllocations(db, {
      bookingCode: "BYP-REC-001",
      venueId,
      packageId: pkgId,
      customerId,
      customerName: "Player P10",
      customerPhone: "+919400000001",
      venueTimezone: "Asia/Kolkata",
      businessDate: "2027-04-01",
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
      .where(eq(marketplaceBookings.id, created.bookingId));

    await checkInBooking(
      db,
      { id: ownerAdminId, role: "OWNER" },
      { bookingId: created.bookingId, now: startAt }
    );
    await completeBookingAndRecordCollection(
      db,
      { id: ownerAdminId, role: "OWNER" },
      {
        bookingId: created.bookingId,
        actualCollectedPaise: 100000,
        collectionMethod: "UPI",
        now: endAt,
      }
    );

    const cleanReport = await reconcileLedgers(db);
    expect(cleanReport.ok).toBe(true);
    expect(cleanReport.issueCount).toBe(0);

    // Insert an exhausted failed refund attempt -> reconciler MUST flag it
    await db.insert(refundAttempts).values({
      refundId: "rfnd_exhausted_test_1",
      bookingId: created.bookingId,
      amountPaise: 20000,
      currency: "INR",
      reason: "Test failure",
      status: "FAILED",
      attempts: 5,
      lastError: "Gateway timeout",
    });

    const dirtyReport = await reconcileLedgers(db);
    expect(dirtyReport.ok).toBe(false);
    expect(dirtyReport.issues.some((i) => i.code === "REFUND_ATTEMPT_FAILED")).toBe(
      true
    );
  });
});
