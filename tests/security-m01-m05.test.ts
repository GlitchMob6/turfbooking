import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { eq } from "drizzle-orm";

process.env.PGLITE_DATA_DIR = "memory://";
process.env.DATABASE_URL = "";

const mocks = vi.hoisted(() => ({
  admin: null as null | {
    id: string;
    email: string;
    name: string;
    role: "SUPER_ADMIN" | "OWNER" | "MANAGER" | "STAFF";
    sessionId: string;
  },
  user: null as null | {
    id: string;
    phoneE164: string | null;
    email: string | null;
    avatarUrl: string | null;
    username: string | null;
  },
  cashfreeStatus: {
    paid: false,
    mock: false,
    cfPaymentId: undefined as string | undefined,
    paidAmountPaise: undefined as number | undefined,
    currency: undefined as string | undefined,
  },
}));

vi.mock("@/lib/admin-auth", () => ({
  getCurrentAdmin: async () => mocks.admin,
}));

vi.mock("@/lib/auth", () => ({
  getCurrentUser: async () => mocks.user,
}));

vi.mock("@/lib/cashfree", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/cashfree")>();
  return {
    ...actual,
    fetchCashfreeOrderPaymentStatus: async () => mocks.cashfreeStatus,
  };
});

import { getDbRuntime, resetDbRuntimeForTests } from "@/db";
import {
  adminUsers,
  auditLogs,
  marketplaceBookings,
  users,
} from "@/db/schema";
import { jsonError } from "@/lib/http";
import { createPendingBookingWithAllocations } from "@/lib/marketplace/allocation";
import {
  createOwnerAccount,
  createVenuePackage,
  createVenueResource,
  registerVenue,
  seedMarketplaceDefaults,
} from "@/lib/marketplace/venue-service";
import { sendOtpSms } from "@/lib/sms";
import { POST as verifyPaymentPost } from "@/app/api/marketplace/bookings/[id]/verify-payment/route";
import { POST as legacyRefundPost } from "@/app/api/admin/bookings/[id]/refund/route";
import { PATCH as patchStaff } from "@/app/api/admin/staff/[id]/route";

const SAME_ORIGIN = {
  "content-type": "application/json",
  origin: "https://bookyourplay.test",
  host: "bookyourplay.test",
};

describe("Medium findings remediation — M-01 through M-05", () => {
  let saId = "";
  let staffId = "";
  let cust1Id = "";
  let cust2Id = "";
  let bookingId = "";

  beforeAll(async () => {
    const { db } = await getDbRuntime();
    const { cricketSportId } = await seedMarketplaceDefaults(db);

    const [sa] = await db
      .insert(adminUsers)
      .values({
        email: "sa.m@byp.test",
        name: "SA M",
        role: "SUPER_ADMIN",
        passwordHash: "scrypt:test:hash",
      })
      .returning();
    const [oa] = await db
      .insert(adminUsers)
      .values({
        email: "oa.m@byp.test",
        name: "OA M",
        role: "OWNER",
        passwordHash: "scrypt:test:hash",
      })
      .returning();
    const [st] = await db
      .insert(adminUsers)
      .values({
        email: "st.m@byp.test",
        name: "ST M",
        role: "STAFF",
        passwordHash: "scrypt:test:hash",
      })
      .returning();
    saId = sa!.id;
    staffId = st!.id;

    const owner = await createOwnerAccount(
      db,
      { id: saId, role: "SUPER_ADMIN" },
      { adminUserId: oa!.id, businessName: "M Arena" }
    );
    const venue = await registerVenue(
      db,
      { id: saId, role: "SUPER_ADMIN" },
      { ownerId: owner.id, slug: "m-venue", name: "M Venue", city: "Nashik" }
    );
    const r = await createVenueResource(
      db,
      { id: oa!.id, role: "OWNER" },
      { venueId: venue.id, sportId: cricketSportId, code: "G1", name: "Ground 1" }
    );
    const pkg = await createVenuePackage(
      db,
      { id: oa!.id, role: "OWNER" },
      { venueId: venue.id, code: "PKG-1", name: "Ground 1", resourceIds: [r.id] }
    );

    const [c1] = await db
      .insert(users)
      .values({ email: "c1.m@byp.test", phoneE164: "+919300000001", username: "C1" })
      .returning();
    const [c2] = await db
      .insert(users)
      .values({ email: "c2.m@byp.test", phoneE164: "+919300000002", username: "C2" })
      .returning();
    cust1Id = c1!.id;
    cust2Id = c2!.id;

    const b = await createPendingBookingWithAllocations(db, {
      bookingCode: "BYP-M-001",
      venueId: venue.id,
      packageId: pkg.id,
      customerId: cust1Id,
      customerName: "C1",
      customerPhone: "+919300000001",
      venueTimezone: "Asia/Kolkata",
      businessDate: "2027-06-01",
      startAt: new Date("2027-06-01T10:00:00.000Z"),
      endAt: new Date("2027-06-01T11:00:00.000Z"),
      totalPaise: 100000,
    });
    bookingId = b.bookingId;
    await db
      .update(marketplaceBookings)
      .set({
        status: "PENDING_PAYMENT",
        reservationFeeMode: "MANDATORY",
        reservationFeeStatus: "PENDING",
        reservationFeePaise: 20000,
        remainingDuePaise: 80000,
      })
      .where(eq(marketplaceBookings.id, bookingId));
  });

  afterAll(async () => {
    mocks.admin = null;
    mocks.user = null;
    await resetDbRuntimeForTests();
  });

  it("M-01: validates ownership, INR currency, and exact fee amount in verify-payment", async () => {
    const { db } = await getDbRuntime();

    // Cross-customer blocked
    mocks.user = { id: cust2Id, phoneE164: null, email: "c2.m@byp.test", avatarUrl: null, username: "C2" };
    const idor = await verifyPaymentPost(
      new Request(`https://bookyourplay.test/api/marketplace/bookings/${bookingId}/verify-payment`, {
        method: "POST",
        headers: SAME_ORIGIN,
      }),
      { params: Promise.resolve({ id: bookingId }) }
    );
    expect(idor.status).toBe(404);

    // Owner customer, USD currency -> 409 CURRENCY_MISMATCH + audit log
    mocks.user = { id: cust1Id, phoneE164: "+919300000001", email: "c1.m@byp.test", avatarUrl: null, username: "C1" };
    mocks.cashfreeStatus = {
      paid: true,
      mock: false,
      cfPaymentId: "cf_m_usd",
      paidAmountPaise: 20000,
      currency: "USD",
    };
    const usd = await verifyPaymentPost(
      new Request(`https://bookyourplay.test/api/marketplace/bookings/${bookingId}/verify-payment`, {
        method: "POST",
        headers: SAME_ORIGIN,
      }),
      { params: Promise.resolve({ id: bookingId }) }
    );
    expect(usd.status).toBe(409);
    expect((await usd.json()).code).toBe("CURRENCY_MISMATCH");

    // Wrong amount -> 409 AMOUNT_MISMATCH + audit log
    mocks.cashfreeStatus = {
      paid: true,
      mock: false,
      cfPaymentId: "cf_m_amt",
      paidAmountPaise: 15000,
      currency: "INR",
    };
    const amt = await verifyPaymentPost(
      new Request(`https://bookyourplay.test/api/marketplace/bookings/${bookingId}/verify-payment`, {
        method: "POST",
        headers: SAME_ORIGIN,
      }),
      { params: Promise.resolve({ id: bookingId }) }
    );
    expect(amt.status).toBe(409);
    expect((await amt.json()).code).toBe("AMOUNT_MISMATCH");

    const auditRows = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityId, bookingId));
    expect(auditRows.some((a) => a.action === "PAYMENT_CURRENCY_MISMATCH")).toBe(true);
    expect(auditRows.some((a) => a.action === "PAYMENT_AMOUNT_MISMATCH")).toBe(true);

    // Valid INR + exact 20000 paise -> PENDING_APPROVAL (never APPROVED)
    mocks.cashfreeStatus = {
      paid: true,
      mock: false,
      cfPaymentId: "cf_m_ok",
      paidAmountPaise: 20000,
      currency: "INR",
    };
    const ok = await verifyPaymentPost(
      new Request(`https://bookyourplay.test/api/marketplace/bookings/${bookingId}/verify-payment`, {
        method: "POST",
        headers: SAME_ORIGIN,
      }),
      { params: Promise.resolve({ id: bookingId }) }
    );
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.paid).toBe(true);
    expect(body.outcome).toBe("MOVED_TO_PENDING_APPROVAL");
    expect(body.booking.status).toBe("PENDING_APPROVAL");
  });

  it("M-02: never logs raw OTP/phone in mock SMS, hides devCode outside dev, and blocks prod mock SMS", async () => {
    const prevEnv = process.env.APP_ENV;
    const prevSms = process.env.SMS_PROVIDER;
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    try {
      process.env.SMS_PROVIDER = "mock";
      process.env.APP_ENV = "staging";
      const stagingRes = await sendOtpSms("+919876543210", "654321");
      expect(stagingRes.devCode).toBeUndefined();
      expect(logSpy).not.toHaveBeenCalled();
      const logged = infoSpy.mock.calls.map((c) => JSON.stringify(c)).join(" ");
      expect(logged).not.toContain("9876543210");
      expect(logged).not.toContain("654321");

      process.env.APP_ENV = "production";
      await expect(sendOtpSms("+919876543210", "654321")).rejects.toThrow(
        /not permitted in production/i
      );
    } finally {
      logSpy.mockRestore();
      infoSpy.mockRestore();
      if (prevEnv === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = prevEnv;
      if (prevSms === undefined) delete process.env.SMS_PROVIDER;
      else process.env.SMS_PROVIDER = prevSms;
    }
  });

  it("M-03: logs structured redacted JSON on unhandled API errors", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = jsonError(new Error("Synthetic internal failure"));
      expect(res.status).toBe(500);
      expect(errSpy).toHaveBeenCalledTimes(1);
      const parsed = JSON.parse(String(errSpy.mock.calls[0]?.[0])) as {
        level: string;
        event: string;
      };
      expect(parsed.level).toBe("error");
      expect(parsed.event).toBe("api_error");
    } finally {
      errSpy.mockRestore();
    }
  });

  it("M-04: gates legacy refund endpoint behind LEGACY_ROUTES_ENABLED while preserving SUPER_ADMIN check", async () => {
    const prevEnv = process.env.APP_ENV;
    const prevLegacy = process.env.LEGACY_ROUTES_ENABLED;
    try {
      process.env.APP_ENV = "production";
      delete process.env.LEGACY_ROUTES_ENABLED;
      mocks.admin = { id: saId, email: "sa.m@byp.test", name: "SA M", role: "SUPER_ADMIN", sessionId: "s" };
      const disabled = await legacyRefundPost(
        new Request("https://bookyourplay.test/api/admin/bookings/x/refund", {
          method: "POST",
          headers: SAME_ORIGIN,
          body: JSON.stringify({ reason: "test" }),
        }),
        { params: Promise.resolve({ id: "00000000-0000-0000-0000-000000000001" }) }
      );
      expect(disabled.status).toBe(410);

      process.env.LEGACY_ROUTES_ENABLED = "true";
      mocks.admin = { id: staffId, email: "st.m@byp.test", name: "ST M", role: "STAFF", sessionId: "s" };
      const forbidden = await legacyRefundPost(
        new Request("https://bookyourplay.test/api/admin/bookings/x/refund", {
          method: "POST",
          headers: SAME_ORIGIN,
          body: JSON.stringify({ reason: "test" }),
        }),
        { params: Promise.resolve({ id: "00000000-0000-0000-0000-000000000001" }) }
      );
      expect(forbidden.status).toBe(403);
    } finally {
      if (prevEnv === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = prevEnv;
      if (prevLegacy === undefined) delete process.env.LEGACY_ROUTES_ENABLED;
      else process.env.LEGACY_ROUTES_ENABLED = prevLegacy;
    }
  });

  it("M-05: rejects direct newPassword in PATCH /api/admin/staff/[id] with 410", async () => {
    mocks.admin = { id: saId, email: "sa.m@byp.test", name: "SA M", role: "SUPER_ADMIN", sessionId: "s" };
    const res = await patchStaff(
      new Request(`https://bookyourplay.test/api/admin/staff/${staffId}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ newPassword: "DirectPassword123!" }),
      }),
      { params: Promise.resolve({ id: staffId }) }
    );
    expect(res.status).toBe(410);
    expect((await res.json()).code).toBe("USE_RESET_TOKEN_ENDPOINT");
  });
});
