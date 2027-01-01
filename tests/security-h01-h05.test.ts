import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";

process.env.PGLITE_DATA_DIR = "memory://";
process.env.DATABASE_URL = "";

const mockAdmin = vi.hoisted(() => ({
  current: null as null | {
    id: string;
    email: string;
    name: string;
    role: "SUPER_ADMIN" | "OWNER" | "MANAGER" | "STAFF";
    sessionId: string;
  },
}));

vi.mock("@/lib/admin-auth", () => ({
  getCurrentAdmin: async () => mockAdmin.current,
}));

import { getDbRuntime, resetDbRuntimeForTests } from "@/db";
import {
  adminUsers,
  bookings,
  grounds,
  pricingRules,
  roleAssignments,
  turfs,
  venues,
} from "@/db/schema";
import { env } from "@/lib/env";
import {
  createOwnerAccount,
  registerVenue,
  seedMarketplaceDefaults,
} from "@/lib/marketplace/venue-service";
import { GET as getLegacyBookings } from "@/app/api/admin/bookings/route";
import { GET as getLegacyStats } from "@/app/api/admin/stats/route";
import { POST as postOfflineBooking } from "@/app/api/admin/bookings/offline/route";
import { PATCH as patchBookingStatus } from "@/app/api/admin/bookings/[id]/status/route";
import { POST as postMockPay } from "@/app/api/marketplace/bookings/[id]/mock-pay/route";

const SAME_ORIGIN = {
  "content-type": "application/json",
  origin: "https://bookyourplay.test",
  host: "bookyourplay.test",
};

describe("Targeted security remediation — H-01 through H-05", () => {
  const sa = { id: "", email: "sa.h@byp.test", name: "SA", role: "SUPER_ADMIN" as const, sessionId: "s-sa" };
  const ownerA = { id: "", email: "oa.h@byp.test", name: "Owner A", role: "OWNER" as const, sessionId: "s-oa" };
  const ownerB = { id: "", email: "ob.h@byp.test", name: "Owner B", role: "OWNER" as const, sessionId: "s-ob" };
  const staffA = { id: "", email: "sta.h@byp.test", name: "Staff A", role: "STAFF" as const, sessionId: "s-sta" };
  const staffARestricted = { id: "", email: "star.h@byp.test", name: "Staff AR", role: "STAFF" as const, sessionId: "s-star" };
  const staffUnassigned = { id: "", email: "stu.h@byp.test", name: "Staff Unassigned", role: "STAFF" as const, sessionId: "s-stu" };

  let turfAId = "";
  let groundA1Id = "";
  let turfBId = "";
  let groundB1Id = "";
  let bookingAId = "";
  let bookingBId = "";
  const businessDate = "2027-05-10";

  beforeAll(async () => {
    const { db } = await getDbRuntime();
    await seedMarketplaceDefaults(db);

    const mkAdmin = async (
      email: string,
      name: string,
      role: "SUPER_ADMIN" | "OWNER" | "STAFF"
    ) => {
      const [row] = await db
        .insert(adminUsers)
        .values({ email, name, role, passwordHash: "scrypt:test:hash" })
        .returning();
      return row!.id;
    };

    sa.id = await mkAdmin(sa.email, sa.name, "SUPER_ADMIN");
    ownerA.id = await mkAdmin(ownerA.email, ownerA.name, "OWNER");
    ownerB.id = await mkAdmin(ownerB.email, ownerB.name, "OWNER");
    staffA.id = await mkAdmin(staffA.email, staffA.name, "STAFF");
    staffARestricted.id = await mkAdmin(staffARestricted.email, staffARestricted.name, "STAFF");
    staffUnassigned.id = await mkAdmin(staffUnassigned.email, staffUnassigned.name, "STAFF");

    // Create two distinct legacy turfs (A & B) with grounds and pricing rules
    const [tA] = await db
      .insert(turfs)
      .values({ code: "HA", name: "Turf HA" })
      .returning();
    const [tB] = await db
      .insert(turfs)
      .values({ code: "HB", name: "Turf HB" })
      .returning();
    turfAId = tA!.id;
    turfBId = tB!.id;

    const [gA1] = await db
      .insert(grounds)
      .values({ turfId: turfAId, code: "HA1", name: "Ground HA1" })
      .returning();
    const [gB1] = await db
      .insert(grounds)
      .values({ turfId: turfBId, code: "HB1", name: "Ground HB1" })
      .returning();
    groundA1Id = gA1!.id;
    groundB1Id = gB1!.id;

    await db.insert(pricingRules).values([
      {
        turfId: turfAId,
        dayType: "WEEKDAY",
        startMinute: 0,
        endMinute: 1200,
        ratePerHourPaise: 100000,
        label: "Std A",
      },
      {
        turfId: turfAId,
        dayType: "WEEKEND",
        startMinute: 0,
        endMinute: 1200,
        ratePerHourPaise: 120000,
        label: "Wknd A",
      },
      {
        turfId: turfBId,
        dayType: "WEEKDAY",
        startMinute: 0,
        endMinute: 1200,
        ratePerHourPaise: 100000,
        label: "Std B",
      },
    ]);

    // Link Turf A -> Venue A (Owner A), Turf B -> Venue B (Owner B)
    const saActor = { id: sa.id, role: "SUPER_ADMIN" as const };
    const ownA = await createOwnerAccount(db, saActor, {
      adminUserId: ownerA.id,
      businessName: "Owner A Legacy",
    });
    const ownB = await createOwnerAccount(db, saActor, {
      adminUserId: ownerB.id,
      businessName: "Owner B Legacy",
    });
    const vA = await registerVenue(db, saActor, {
      ownerId: ownA.id,
      slug: "legacy-venue-a",
      name: "Venue A",
      city: "Nashik",
    });
    const vB = await registerVenue(db, saActor, {
      ownerId: ownB.id,
      slug: "legacy-venue-b",
      name: "Venue B",
      city: "Pune",
    });
    await db.update(venues).set({ legacyTurfId: turfAId }).where(eq(venues.id, vA.id));
    await db.update(venues).set({ legacyTurfId: turfBId }).where(eq(venues.id, vB.id));

    await db.insert(roleAssignments).values([
      {
        adminUserId: staffA.id,
        ownerId: ownA.id,
        venueId: vA.id,
        role: "STAFF",
        permissions: [
          "bookings.view",
          "offline.create",
          "checkin.qr",
          "collections.record",
          "noshow.mark",
          "bookings.manage",
        ],
      },
      {
        adminUserId: staffARestricted.id,
        ownerId: ownA.id,
        venueId: vA.id,
        role: "STAFF",
        permissions: ["bookings.view", "checkin.qr"],
      },
    ]);

    // Seed one confirmed booking on Turf A and one on Turf B
    const [bA] = await db
      .insert(bookings)
      .values({
        bookingCode: "LEG-A-001",
        source: "OFFLINE",
        scope: "GROUND",
        turfId: turfAId,
        customerName: "Alice VenueA",
        customerPhone: "+919111111111",
        businessDate,
        startAt: new Date("2027-05-10T04:30:00.000Z"),
        endAt: new Date("2027-05-10T05:30:00.000Z"),
        durationMinutes: 60,
        status: "CONFIRMED",
        paymentMethod: "CASH",
        paymentStatus: "UNPAID",
        totalPaise: 100000,
      })
      .returning();
    const [bB] = await db
      .insert(bookings)
      .values({
        bookingCode: "LEG-B-001",
        source: "OFFLINE",
        scope: "GROUND",
        turfId: turfBId,
        customerName: "Bob VenueB Secret",
        customerPhone: "+919222222222",
        businessDate,
        startAt: new Date("2027-05-10T04:30:00.000Z"),
        endAt: new Date("2027-05-10T05:30:00.000Z"),
        durationMinutes: 60,
        status: "CONFIRMED",
        paymentMethod: "CASH",
        paymentStatus: "PAID",
        totalPaise: 250000,
      })
      .returning();
    bookingAId = bA!.id;
    bookingBId = bB!.id;
  });

  afterAll(async () => {
    mockAdmin.current = null;
    await resetDbRuntimeForTests();
  });

  it("H-01: enforces venue-scoped RBAC, permissions, and valid status transitions on legacy bookings", async () => {
    // Staff A blocked from updating Turf B booking (cross-venue)
    mockAdmin.current = staffA;
    const crossStaff = await patchBookingStatus(
      new Request(`https://bookyourplay.test/api/admin/bookings/${bookingBId}/status`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ action: "CANCEL" }),
      }),
      { params: Promise.resolve({ id: bookingBId }) }
    );
    expect(crossStaff.status).toBe(403);

    // Owner B blocked from updating Turf A booking (cross-owner)
    mockAdmin.current = ownerB;
    const crossOwner = await patchBookingStatus(
      new Request(`https://bookyourplay.test/api/admin/bookings/${bookingAId}/status`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ action: "MARK_PAID", paymentMethod: "CASH" }),
      }),
      { params: Promise.resolve({ id: bookingAId }) }
    );
    expect(crossOwner.status).toBe(403);

    // Restricted Staff A (no collections.record) blocked from MARK_PAID
    mockAdmin.current = staffARestricted;
    const noPerm = await patchBookingStatus(
      new Request(`https://bookyourplay.test/api/admin/bookings/${bookingAId}/status`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ action: "MARK_PAID", paymentMethod: "UPI" }),
      }),
      { params: Promise.resolve({ id: bookingAId }) }
    );
    expect(noPerm.status).toBe(403);

    // Legitimate Staff A CAN MARK_PAID + CHECK_IN on authorized Turf A
    mockAdmin.current = staffA;
    const paidRes = await patchBookingStatus(
      new Request(`https://bookyourplay.test/api/admin/bookings/${bookingAId}/status`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ action: "MARK_PAID", paymentMethod: "UPI" }),
      }),
      { params: Promise.resolve({ id: bookingAId }) }
    );
    expect(paidRes.status).toBe(200);

    // Duplicate MARK_PAID rejected (409 ALREADY_PAID)
    const dupPaid = await patchBookingStatus(
      new Request(`https://bookyourplay.test/api/admin/bookings/${bookingAId}/status`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ action: "MARK_PAID", paymentMethod: "UPI" }),
      }),
      { params: Promise.resolve({ id: bookingAId }) }
    );
    expect(dupPaid.status).toBe(409);

    const checkInRes = await patchBookingStatus(
      new Request(`https://bookyourplay.test/api/admin/bookings/${bookingAId}/status`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ action: "CHECK_IN" }),
      }),
      { params: Promise.resolve({ id: bookingAId }) }
    );
    expect(checkInRes.status).toBe(200);

    // Invalid transition: NO_SHOW after CHECK_IN rejected (409)
    const badTrans = await patchBookingStatus(
      new Request(`https://bookyourplay.test/api/admin/bookings/${bookingAId}/status`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ action: "NO_SHOW" }),
      }),
      { params: Promise.resolve({ id: bookingAId }) }
    );
    expect(badTrans.status).toBe(409);
  });

  it("H-02: preserves authorized offline bookings & blocks while guarding venue scope, price overrides & conflicts", async () => {
    const startAt = "2027-05-10T06:30:00.000Z";
    const endAt = "2027-05-10T07:30:00.000Z";

    // Staff A blocked on Turf B
    mockAdmin.current = staffA;
    const crossOffline = await postOfflineBooking(
      new Request("https://bookyourplay.test/api/admin/bookings/offline", {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          source: "OFFLINE",
          turfId: turfBId,
          scope: "GROUND",
          groundId: groundB1Id,
          businessDate,
          startAt,
          endAt,
          customerName: "Cross Attempt",
        }),
      })
    );
    expect(crossOffline.status).toBe(403);

    // Staff A (no pricing.manage) blocked from arbitrary customTotalPaise override
    const staffOverride = await postOfflineBooking(
      new Request("https://bookyourplay.test/api/admin/bookings/offline", {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          source: "OFFLINE",
          turfId: turfAId,
          scope: "GROUND",
          groundId: groundA1Id,
          businessDate,
          startAt,
          endAt,
          customerName: "Override Attempt",
          customTotalPaise: 100,
          notes: "Trying cheap rate",
        }),
      })
    );
    expect(staffOverride.status).toBe(403);

    // Owner A attempting price override WITHOUT reason -> 422 OVERRIDE_REASON_REQUIRED
    mockAdmin.current = ownerA;
    const noReason = await postOfflineBooking(
      new Request("https://bookyourplay.test/api/admin/bookings/offline", {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          source: "OFFLINE",
          turfId: turfAId,
          scope: "GROUND",
          groundId: groundA1Id,
          businessDate,
          startAt,
          endAt,
          customerName: "Owner Override",
          customTotalPaise: 50000,
        }),
      })
    );
    expect(noReason.status).toBe(422);

    // Legitimate Staff A offline booking (server-computed rate) succeeds (201)
    mockAdmin.current = staffA;
    const okOffline = await postOfflineBooking(
      new Request("https://bookyourplay.test/api/admin/bookings/offline", {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          source: "OFFLINE",
          turfId: turfAId,
          scope: "GROUND",
          groundId: groundA1Id,
          businessDate,
          startAt,
          endAt,
          customerName: "Walk-in Player",
        }),
      })
    );
    expect(okOffline.status).toBe(201);

    // Overlapping slot block on same ground/time MUST fail with 409 SLOT_CONFLICT
    const conflict = await postOfflineBooking(
      new Request("https://bookyourplay.test/api/admin/bookings/offline", {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          source: "BLOCK",
          turfId: turfAId,
          scope: "GROUND",
          groundId: groundA1Id,
          businessDate,
          startAt,
          endAt,
          customerName: "Maintenance",
        }),
      })
    );
    expect(conflict.status).toBe(409);

    // Owner A authorized price override WITH reason on next open slot succeeds (201)
    mockAdmin.current = ownerA;
    const okOverride = await postOfflineBooking(
      new Request("https://bookyourplay.test/api/admin/bookings/offline", {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          source: "OFFLINE",
          turfId: turfAId,
          scope: "GROUND",
          groundId: groundA1Id,
          businessDate,
          startAt: "2027-05-10T07:30:00.000Z",
          endAt: "2027-05-10T08:30:00.000Z",
          customerName: "Regular Team",
          customTotalPaise: 80000,
          notes: "Loyalty discount approved by owner",
        }),
      })
    );
    expect(okOverride.status).toBe(201);
    expect((await okOverride.json()).booking.totalPaise).toBe(80000);
  });

  it("H-03: restricts legacy customer PII and revenue stats by role and venue ownership", async () => {
    // Unassigned staff sees empty bookings and zero stats
    mockAdmin.current = staffUnassigned;
    const emptyList = await (
      await getLegacyBookings(new Request("https://bookyourplay.test/api/admin/bookings"))
    ).json();
    expect(emptyList.bookings).toHaveLength(0);

    // Staff A sees ONLY Turf A bookings (never Bob VenueB Secret) and revenue is masked (no finance.view)
    mockAdmin.current = staffA;
    const staffList = await (
      await getLegacyBookings(new Request("https://bookyourplay.test/api/admin/bookings"))
    ).json();
    expect(staffList.bookings.every((b: { customerName: string }) => b.customerName !== "Bob VenueB Secret")).toBe(true);
    expect(staffList.bookings.some((b: { customerName: string }) => b.customerName === "Alice VenueA")).toBe(true);

    const staffStats = await (
      await getLegacyStats(new Request(`https://bookyourplay.test/api/admin/stats?date=${businessDate}`))
    ).json();
    expect(staffStats.revenuePaidPaise).toBe(0);
    expect(staffStats.pendingCollectPaise).toBe(0);

    // Owner A sees ONLY Turf A revenue (not Turf B's 250000 paise)
    mockAdmin.current = ownerA;
    const ownerStats = await (
      await getLegacyStats(new Request(`https://bookyourplay.test/api/admin/stats?date=${businessDate}`))
    ).json();
    expect(ownerStats.revenuePaidPaise).toBeLessThan(250000 + 180000);
    expect(ownerStats.revenuePaidPaise).toBe(280000); // 100k (A1 paid) + 100k (Walk-in) + 80k (Override)

    // Super Admin retains platform-wide view (includes Turf B's Bob)
    mockAdmin.current = sa;
    const saList = await (
      await getLegacyBookings(new Request("https://bookyourplay.test/api/admin/bookings"))
    ).json();
    expect(saList.bookings.some((b: { customerName: string }) => b.customerName === "Bob VenueB Secret")).toBe(true);
  });

  it("H-04: isolates wrangler.jsonc staging & production bindings with zero mock/demo leakage", () => {
    const raw = fs.readFileSync(
      path.resolve(process.cwd(), "wrangler.jsonc"),
      "utf8"
    );
    const withoutComments = raw.replace(/^\s*\/\/.*$/gm, "");
    const cfg = JSON.parse(withoutComments) as {
      vars: Record<string, string>;
      env: {
        staging: {
          assets: unknown;
          triggers: { crons: string[] };
          hyperdrive: Array<{ binding: string; id: string }>;
          vars: Record<string, string>;
        };
        production: {
          assets: unknown;
          triggers: { crons: string[] };
          hyperdrive: Array<{ binding: string; id: string }>;
          vars: Record<string, string>;
        };
      };
    };

    // Default top-level vars must NOT contain demo OTP or mock SMS
    expect(cfg.vars.DEMO_OTP_PHONE).toBeUndefined();
    expect(cfg.vars.DEMO_OTP_CODE).toBeUndefined();
    expect(cfg.vars.SMS_PROVIDER).toBeUndefined();

    // Production env must explicitly declare all non-inherited bindings + strict vars
    expect(cfg.env.production.assets).toBeDefined();
    expect(cfg.env.production.triggers.crons.length).toBeGreaterThan(0);
    expect(cfg.env.production.hyperdrive[0]?.binding).toBe("HYPERDRIVE");
    expect(cfg.env.production.vars.APP_ENV).toBe("production");
    expect(cfg.env.production.vars.CASHFREE_ENV).toBe("PRODUCTION");
    expect(cfg.env.production.vars.LEGACY_ROUTES_ENABLED).toBe("false");
    expect(cfg.env.production.vars.SMS_PROVIDER).toBeUndefined();
    expect(cfg.env.production.vars.DEMO_OTP_PHONE).toBeUndefined();
    expect(cfg.env.production.vars.DEMO_OTP_CODE).toBeUndefined();
    expect(cfg.env.production.vars.CASHFREE_MOCK_MODE).toBeUndefined();

    // Staging env must also explicitly declare assets, crons, hyperdrive
    expect(cfg.env.staging.assets).toBeDefined();
    expect(cfg.env.staging.triggers.crons.length).toBeGreaterThan(0);
    expect(cfg.env.staging.hyperdrive[0]?.binding).toBe("HYPERDRIVE");
    expect(cfg.env.staging.vars.APP_ENV).toBe("staging");
  });

  it("H-05: hard-disables mock payments whenever APP_ENV=production or CASHFREE_ENV=PRODUCTION", async () => {
    const keys = [
      "APP_ENV",
      "CASHFREE_ENV",
      "CASHFREE_MOCK_MODE",
      "CASHFREE_APP_ID",
      "CASHFREE_SECRET_KEY",
    ] as const;
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));

    try {
      // 1) APP_ENV=production with CASHFREE_ENV unset & missing keys
      process.env.APP_ENV = "production";
      delete process.env.CASHFREE_ENV;
      delete process.env.CASHFREE_APP_ID;
      delete process.env.CASHFREE_SECRET_KEY;
      process.env.CASHFREE_MOCK_MODE = "true";
      expect(env.isCashfreeMock).toBe(false);
      const r1 = await postMockPay(
        new Request("https://bookyourplay.test/api/marketplace/bookings/x/mock-pay", {
          method: "POST",
          body: JSON.stringify({ outcome: "SUCCESS" }),
        }),
        { params: Promise.resolve({ id: "00000000-0000-0000-0000-000000000001" }) }
      );
      expect(r1.status).toBe(404);

      // 2) APP_ENV=production with CASHFREE_ENV=SANDBOX
      process.env.CASHFREE_ENV = "SANDBOX";
      expect(env.isCashfreeMock).toBe(false);

      // 3) APP_ENV=staging with CASHFREE_ENV=PRODUCTION
      process.env.APP_ENV = "staging";
      process.env.CASHFREE_ENV = "PRODUCTION";
      expect(env.isCashfreeMock).toBe(false);

      // 4) APP_ENV=development + SANDBOX + mock mode -> preserved
      process.env.APP_ENV = "development";
      process.env.CASHFREE_ENV = "SANDBOX";
      process.env.CASHFREE_MOCK_MODE = "true";
      expect(env.isCashfreeMock).toBe(true);
    } finally {
      for (const k of keys) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  });
});
