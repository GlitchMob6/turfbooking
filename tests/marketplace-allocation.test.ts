import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";

process.env.PGLITE_DATA_DIR = "memory://";
process.env.DATABASE_URL = "";

import { getDbRuntime, resetDbRuntimeForTests } from "@/db";
import {
  adminUsers,
  marketplaceBookings,
  resourceAllocations,
  users,
} from "@/db/schema";
import {
  createPendingBookingWithAllocations,
  releaseBookingAllocations,
} from "@/lib/marketplace/allocation";
import {
  backfillLegacyArenaToMarketplace,
  createOwnerAccount,
  createVenuePackage,
  createVenueResource,
  registerVenue,
  seedMarketplaceDefaults,
} from "@/lib/marketplace/venue-service";

describe("Bookyourplace (BYT) physical resource & package allocation integrity", () => {
  let superAdminId = "";
  let venueId = "";
  let customer1Id = "";
  let customer2Id = "";

  let pkgG1 = "";
  let pkgG2 = "";
  let pkgComboG1G2 = "";
  let pkgComboG2G3 = "";
  let pkgWholeVenue = "";

  beforeAll(async () => {
    const { db } = await getDbRuntime();
    const { cricketSportId } = await seedMarketplaceDefaults(db);

    const [sa] = await db
      .insert(adminUsers)
      .values({
        email: "alloc.sa@byt.test",
        name: "SA",
        role: "SUPER_ADMIN",
        passwordHash: "scrypt:test:hash",
      })
      .returning();
    superAdminId = sa!.id;
    const saActor = { id: superAdminId, role: "SUPER_ADMIN" as const };

    const owner = await createOwnerAccount(db, saActor, {
      adminUserId: superAdminId,
      businessName: "Test Multi-Resource Owner",
    });

    const venue = await registerVenue(db, saActor, {
      ownerId: owner.id,
      slug: "byt-multi-test-venue",
      name: "BYT Multi-Resource Venue",
      timezone: "Asia/Kolkata",
    });
    venueId = venue.id;

    // 3 physical resources at this venue
    const r1 = await createVenueResource(db, saActor, {
      venueId,
      sportId: cricketSportId,
      code: "G1",
      name: "Ground 1",
    });
    const r2 = await createVenueResource(db, saActor, {
      venueId,
      sportId: cricketSportId,
      code: "G2",
      name: "Ground 2",
    });
    const r3 = await createVenueResource(db, saActor, {
      venueId,
      sportId: cricketSportId,
      code: "G3",
      name: "Ground 3",
    });

    // Overlapping packages sharing underlying physical resources
    pkgG1 = (
      await createVenuePackage(db, saActor, {
        venueId,
        code: "SINGLE-G1",
        name: "Ground 1 Only",
        resourceIds: [r1.id],
      })
    ).id;
    pkgG2 = (
      await createVenuePackage(db, saActor, {
        venueId,
        code: "SINGLE-G2",
        name: "Ground 2 Only",
        resourceIds: [r2.id],
      })
    ).id;
    pkgComboG1G2 = (
      await createVenuePackage(db, saActor, {
        venueId,
        code: "COMBO-G1-G2",
        name: "Combo G1 + G2",
        resourceIds: [r1.id, r2.id],
      })
    ).id;
    pkgComboG2G3 = (
      await createVenuePackage(db, saActor, {
        venueId,
        code: "COMBO-G2-G3",
        name: "Combo G2 + G3",
        resourceIds: [r2.id, r3.id],
      })
    ).id;
    pkgWholeVenue = (
      await createVenuePackage(db, saActor, {
        venueId,
        code: "WHOLE-VENUE",
        name: "Whole Venue (G1 + G2 + G3)",
        isWholeVenue: true,
        resourceIds: [],
      })
    ).id;

    const [c1] = await db
      .insert(users)
      .values({ phoneE164: "+919600000001", username: "PlayerA" })
      .returning();
    const [c2] = await db
      .insert(users)
      .values({ phoneE164: "+919600000002", username: "PlayerB" })
      .returning();
    customer1Id = c1!.id;
    customer2Id = c2!.id;
  });

  afterAll(async () => {
    await resetDbRuntimeForTests();
  });

  it("blocks overlapping bookings between two DIFFERENT packages sharing a physical resource (G2)", async () => {
    const { db } = await getDbRuntime();
    const startAt = new Date("2026-12-28T10:00:00.000Z");
    const endAt = new Date("2026-12-28T11:30:00.000Z");

    const first = await createPendingBookingWithAllocations(db, {
      bookingCode: "BYT-PKG-001",
      venueId,
      packageId: pkgComboG1G2,
      customerId: customer1Id,
      customerName: "PlayerA",
      customerPhone: "+919600000001",
      venueTimezone: "Asia/Kolkata",
      businessDate: "2026-12-28",
      startAt,
      endAt,
      totalPaise: 200000,
    });
    expect(first.status).toBe("PENDING_APPROVAL");
    expect(first.resourceIds).toHaveLength(2);

    // G2+G3 shares G2 -> must fail with RESOURCE_CONFLICT
    await expect(
      createPendingBookingWithAllocations(db, {
        bookingCode: "BYT-PKG-002",
        venueId,
        packageId: pkgComboG2G3,
        customerId: customer2Id,
        customerName: "PlayerB",
        customerPhone: "+919600000002",
        venueTimezone: "Asia/Kolkata",
        businessDate: "2026-12-28",
        startAt: new Date("2026-12-28T10:30:00.000Z"),
        endAt: new Date("2026-12-28T12:00:00.000Z"),
        totalPaise: 200000,
      })
    ).rejects.toThrow(/overlap/i);
  });

  it("blocks single-resource and whole-venue concurrent race so exactly ONE wins", async () => {
    const { db } = await getDbRuntime();
    const startAt = new Date("2026-12-29T12:00:00.000Z");
    const endAt = new Date("2026-12-29T13:00:00.000Z");

    const results = await Promise.allSettled([
      createPendingBookingWithAllocations(db, {
        bookingCode: "BYT-RACE-G1",
        venueId,
        packageId: pkgG1,
        customerId: customer1Id,
        customerName: "PlayerA",
        customerPhone: "+919600000001",
        venueTimezone: "Asia/Kolkata",
        businessDate: "2026-12-29",
        startAt,
        endAt,
        totalPaise: 100000,
      }),
      createPendingBookingWithAllocations(db, {
        bookingCode: "BYT-RACE-WHOLE",
        venueId,
        packageId: pkgWholeVenue,
        customerId: customer2Id,
        customerName: "PlayerB",
        customerPhone: "+919600000002",
        venueTimezone: "Asia/Kolkata",
        businessDate: "2026-12-29",
        startAt,
        endAt,
        totalPaise: 280000,
      }),
      createPendingBookingWithAllocations(db, {
        bookingCode: "BYT-RACE-COMBO",
        venueId,
        packageId: pkgComboG1G2,
        customerId: customer2Id,
        customerName: "PlayerB",
        customerPhone: "+919600000002",
        venueTimezone: "Asia/Kolkata",
        businessDate: "2026-12-29",
        startAt,
        endAt,
        totalPaise: 190000,
      }),
    ]);

    const wins = results.filter((r) => r.status === "fulfilled");
    const losses = results.filter((r) => r.status === "rejected");
    expect(wins).toHaveLength(1);
    expect(losses).toHaveLength(2);
  });

  it("releases ALL underlying physical allocations when a pending approval expires or is rejected", async () => {
    const { db } = await getDbRuntime();
    const startAt = new Date("2026-12-31T08:00:00.000Z");
    const endAt = new Date("2026-12-31T09:00:00.000Z");

    const whole = await createPendingBookingWithAllocations(db, {
      bookingCode: "BYT-REL-WHOLE",
      venueId,
      packageId: pkgWholeVenue,
      customerId: customer1Id,
      customerName: "PlayerA",
      customerPhone: "+919600000001",
      venueTimezone: "Asia/Kolkata",
      businessDate: "2026-12-31",
      startAt,
      endAt,
      totalPaise: 300000,
    });
    expect(whole.resourceIds).toHaveLength(3);

    const releasedCount = await releaseBookingAllocations(db, whole.bookingId);
    expect(releasedCount).toBe(3);

    await db
      .update(marketplaceBookings)
      .set({ status: "APPROVAL_EXPIRED" })
      .where(eq(marketplaceBookings.id, whole.bookingId));

    const remainingActive = await db
      .select()
      .from(resourceAllocations)
      .where(eq(resourceAllocations.bookingId, whole.bookingId));
    expect(remainingActive.every((a) => a.isActive === false)).toBe(true);

    // Individual ground G2 can now be booked cleanly for the exact same time
    const rebook = await createPendingBookingWithAllocations(db, {
      bookingCode: "BYT-REL-G2",
      venueId,
      packageId: pkgG2,
      customerId: customer2Id,
      customerName: "PlayerB",
      customerPhone: "+919600000002",
      venueTimezone: "Asia/Kolkata",
      businessDate: "2026-12-31",
      startAt,
      endAt,
      totalPaise: 100000,
    });
    expect(rebook.status).toBe("PENDING_APPROVAL");
  });

  it("marks bookings within 60m as skipping attendance reminders while STILL requiring manual approval", async () => {
    const { db } = await getDbRuntime();
    const soonStart = new Date(Date.now() + 30 * 60_000);
    const soonEnd = new Date(soonStart.getTime() + 60 * 60_000);

    const created = await createPendingBookingWithAllocations(db, {
      bookingCode: "BYT-SOON-001",
      venueId,
      packageId: pkgG1,
      customerId: customer1Id,
      customerName: "PlayerA",
      customerPhone: "+919600000001",
      venueTimezone: "Asia/Kolkata",
      businessDate: "2026-12-26",
      startAt: soonStart,
      endAt: soonEnd,
      totalPaise: 100000,
    });

    const [row] = await db
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, created.bookingId));
    expect(row!.status).toBe("PENDING_APPROVAL"); // NEVER auto-approved!
    expect(row!.approvedAt).toBeNull();
    expect(row!.skipAttendanceReminders).toBe(true);
  });

  it("backfills legacy turfs/grounds non-destructively and idempotently", async () => {
    const { db } = await getDbRuntime();
    const saActor = { id: superAdminId, role: "SUPER_ADMIN" as const };

    const run1 = await backfillLegacyArenaToMarketplace(db, saActor);
    expect(run1.venuesCreated).toBe(3);
    expect(run1.resourcesCreated).toBe(6);
    expect(run1.packagesCreated).toBe(9); // 6 single + 3 whole-venue

    // Running twice creates zero duplicates
    const run2 = await backfillLegacyArenaToMarketplace(db, saActor);
    expect(run2.venuesCreated).toBe(0);
    expect(run2.resourcesCreated).toBe(0);
    expect(run2.packagesCreated).toBe(0);
  });
});
