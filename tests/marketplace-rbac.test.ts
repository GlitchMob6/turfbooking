import { describe, it, expect, beforeAll, afterAll } from "vitest";

process.env.PGLITE_DATA_DIR = "memory://";
process.env.DATABASE_URL = "";

import { getDbRuntime, resetDbRuntimeForTests } from "@/db";
import { adminUsers, roleAssignments, users } from "@/db/schema";
import {
  assertCustomerOwnsBooking,
  assertMobileRoleAllowed,
  assertOwnerFinancialAccess,
  assertOwnerOrSuperAdminForVenue,
  assertSuperAdmin,
  assertVenuePermission,
  canAccessMobileApp,
  getAssignedVenueIds,
} from "@/lib/marketplace/permissions";
import {
  createOwnerAccount,
  createVenuePackage,
  createVenueResource,
  registerVenue,
  seedMarketplaceDefaults,
} from "@/lib/marketplace/venue-service";
import { createPendingBookingWithAllocations } from "@/lib/marketplace/allocation";

describe("Bookyourplace (BYT) multi-tenant RBAC & isolation", () => {
  let superAdminId = "";
  let ownerAUserId = "";
  let ownerBUserId = "";
  let managerUserId = "";
  let staffUserId = "";
  let customer1Id = "";
  let customer2Id = "";

  let ownerAId = "";
  let ownerBId = "";
  let venueA1Id = "";
  let venueA2Id = "";
  let venueB1Id = "";
  let resourceA1Id = "";
  let resourceB1Id = "";
  let packageA1Id = "";
  let booking1Id = "";

  beforeAll(async () => {
    const { db } = await getDbRuntime();
    const { cricketSportId } = await seedMarketplaceDefaults(db);

    const makeAdmin = async (
      email: string,
      name: string,
      role: "SUPER_ADMIN" | "OWNER" | "MANAGER" | "STAFF"
    ) => {
      const [row] = await db
        .insert(adminUsers)
        .values({ email, name, role, passwordHash: "scrypt:test:hash" })
        .returning();
      return row!.id;
    };

    superAdminId = await makeAdmin("sa@byt.test", "Super Admin", "SUPER_ADMIN");
    ownerAUserId = await makeAdmin("owner.a@byt.test", "Owner A", "OWNER");
    ownerBUserId = await makeAdmin("owner.b@byt.test", "Owner B", "OWNER");
    managerUserId = await makeAdmin("mgr.a1@byt.test", "Manager A1", "MANAGER");
    staffUserId = await makeAdmin("staff.a1@byt.test", "Staff A1", "STAFF");

    const sa = { id: superAdminId, role: "SUPER_ADMIN" as const };

    const ownerA = await createOwnerAccount(db, sa, {
      adminUserId: ownerAUserId,
      businessName: "Owner A Sports",
    });
    const ownerB = await createOwnerAccount(db, sa, {
      adminUserId: ownerBUserId,
      businessName: "Owner B Arenas",
    });
    ownerAId = ownerA.id;
    ownerBId = ownerB.id;

    // Owner A owns MULTIPLE venues
    const vA1 = await registerVenue(db, sa, {
      ownerId: ownerAId,
      slug: "owner-a-north",
      name: "Owner A North",
      city: "CityOne",
    });
    const vA2 = await registerVenue(db, sa, {
      ownerId: ownerAId,
      slug: "owner-a-south",
      name: "Owner A South",
      city: "CityOne",
    });
    const vB1 = await registerVenue(db, sa, {
      ownerId: ownerBId,
      slug: "owner-b-west",
      name: "Owner B West",
      city: "CityTwo",
    });
    venueA1Id = vA1.id;
    venueA2Id = vA2.id;
    venueB1Id = vB1.id;

    const rA1 = await createVenueResource(db, { id: ownerAUserId, role: "OWNER" }, {
      venueId: venueA1Id,
      sportId: cricketSportId,
      code: "P1",
      name: "Pitch 1",
    });
    const rB1 = await createVenueResource(db, { id: ownerBUserId, role: "OWNER" }, {
      venueId: venueB1Id,
      sportId: cricketSportId,
      code: "P1",
      name: "Pitch B1",
    });
    resourceA1Id = rA1.id;
    resourceB1Id = rB1.id;

    const pA1 = await createVenuePackage(db, { id: ownerAUserId, role: "OWNER" }, {
      venueId: venueA1Id,
      code: "PKG-P1",
      name: "Single Pitch 1",
      resourceIds: [resourceA1Id],
    });
    packageA1Id = pA1.id;

    // Manager assigned ONLY to Venue A1 with bookings.approve only (NO pricing.manage)
    await db.insert(roleAssignments).values({
      adminUserId: managerUserId,
      ownerId: ownerAId,
      venueId: venueA1Id,
      role: "MANAGER",
      permissions: ["bookings.view", "bookings.approve"],
    });

    // Staff assigned to BOTH Venue A1 and Venue A2 with checkin.qr + collections.record
    await db.insert(roleAssignments).values([
      {
        adminUserId: staffUserId,
        ownerId: ownerAId,
        venueId: venueA1Id,
        role: "STAFF",
        permissions: ["bookings.view", "checkin.qr", "collections.record"],
      },
      {
        adminUserId: staffUserId,
        ownerId: ownerAId,
        venueId: venueA2Id,
        role: "STAFF",
        permissions: ["bookings.view", "checkin.qr"],
      },
    ]);

    const [c1] = await db
      .insert(users)
      .values({ phoneE164: "+919700000001", username: "CustomerOne" })
      .returning();
    const [c2] = await db
      .insert(users)
      .values({ phoneE164: "+919700000002", username: "CustomerTwo" })
      .returning();
    customer1Id = c1!.id;
    customer2Id = c2!.id;

    const b1 = await createPendingBookingWithAllocations(db, {
      bookingCode: "BYT-RBAC-001",
      venueId: venueA1Id,
      packageId: packageA1Id,
      customerId: customer1Id,
      customerName: "CustomerOne",
      customerPhone: "+919700000001",
      venueTimezone: "Asia/Kolkata",
      businessDate: "2026-12-30",
      startAt: new Date("2026-12-30T10:00:00.000Z"),
      endAt: new Date("2026-12-30T11:00:00.000Z"),
      totalPaise: 100000,
    });
    booking1Id = b1.bookingId;
  });

  afterAll(async () => {
    await resetDbRuntimeForTests();
  });

  it("enforces mobile app role restrictions (CUSTOMER & STAFF only)", () => {
    expect(canAccessMobileApp("CUSTOMER")).toBe(true);
    expect(canAccessMobileApp("STAFF")).toBe(true);
    expect(canAccessMobileApp("OWNER")).toBe(false);
    expect(canAccessMobileApp("MANAGER")).toBe(false);
    expect(canAccessMobileApp("SUPER_ADMIN")).toBe(false);

    expect(() => assertMobileRoleAllowed("OWNER")).toThrow(/Web Portal/i);
    expect(() => assertMobileRoleAllowed("MANAGER")).toThrow(/Web Portal/i);
    expect(() => assertMobileRoleAllowed("SUPER_ADMIN")).toThrow(/Web Portal/i);
  });

  it("allows only Super Admin to create owners and register venues", async () => {
    const { db } = await getDbRuntime();
    expect(() => assertSuperAdmin({ id: ownerAUserId, role: "OWNER" })).toThrow();
    expect(() => assertSuperAdmin({ id: managerUserId, role: "MANAGER" })).toThrow();
    expect(() => assertSuperAdmin({ id: staffUserId, role: "STAFF" })).toThrow();

    await expect(
      registerVenue(db, { id: ownerAUserId, role: "OWNER" }, {
        ownerId: ownerAId,
        slug: "illegal-venue",
        name: "Unauthorized",
      })
    ).rejects.toThrow(/Super Admin/i);
  });

  it("prevents cross-owner venue, resource, package, and financial access", async () => {
    const { db } = await getDbRuntime();
    const ownerAActor = { id: ownerAUserId, role: "OWNER" as const };

    // Owner A owns both A1 and A2
    await expect(
      assertOwnerOrSuperAdminForVenue(db, ownerAActor, venueA1Id)
    ).resolves.toBeUndefined();
    await expect(
      assertOwnerOrSuperAdminForVenue(db, ownerAActor, venueA2Id)
    ).resolves.toBeUndefined();

    // Owner A CANNOT access Owner B's venue or financials
    await expect(
      assertOwnerOrSuperAdminForVenue(db, ownerAActor, venueB1Id)
    ).rejects.toThrow(/Cross-owner/i);
    await expect(
      assertOwnerFinancialAccess(db, ownerAActor, ownerBId)
    ).rejects.toThrow(/Cross-owner/i);
    await expect(
      assertOwnerFinancialAccess(db, ownerAActor, ownerAId)
    ).resolves.toBeUndefined();

    // Owner A CANNOT create a package mixing Owner B's physical resource
    await expect(
      createVenuePackage(db, ownerAActor, {
        venueId: venueA1Id,
        code: "CROSS-VENUE",
        name: "Bad Combo",
        resourceIds: [resourceA1Id, resourceB1Id],
      })
    ).rejects.toThrow(/another venue/i);
  });

  it("enforces explicit Manager permissions and prevents scope creep", async () => {
    const { db } = await getDbRuntime();
    const mgr = { id: managerUserId, role: "MANAGER" as const };

    await expect(
      assertVenuePermission(db, mgr, venueA1Id, "bookings.approve")
    ).resolves.toBeUndefined();
    await expect(
      assertVenuePermission(db, mgr, venueA1Id, "pricing.manage")
    ).rejects.toThrow(/Missing required permission/i);
    await expect(
      assertVenuePermission(db, mgr, venueA2Id, "bookings.approve")
    ).rejects.toThrow(/not assigned/i);
  });

  it("restricts multi-venue Staff to assigned venues and per-venue permissions", async () => {
    const { db } = await getDbRuntime();
    const staff = { id: staffUserId, role: "STAFF" as const };

    const assigned = await getAssignedVenueIds(db, staff);
    expect(assigned.sort()).toEqual([venueA1Id, venueA2Id].sort());

    await expect(
      assertVenuePermission(db, staff, venueA1Id, "collections.record")
    ).resolves.toBeUndefined();
    // Venue A2 only granted bookings.view & checkin.qr (NOT collections.record)
    await expect(
      assertVenuePermission(db, staff, venueA2Id, "collections.record")
    ).rejects.toThrow(/Missing required permission/i);
    // Unassigned Venue B1 rejected completely
    await expect(
      assertVenuePermission(db, staff, venueB1Id, "checkin.qr")
    ).rejects.toThrow(/not assigned/i);
  });

  it("prevents a customer from accessing another customer's booking", async () => {
    const { db } = await getDbRuntime();
    const owned = await assertCustomerOwnsBooking(db, customer1Id, booking1Id);
    expect(owned.id).toBe(booking1Id);

    await expect(
      assertCustomerOwnsBooking(db, customer2Id, booking1Id)
    ).rejects.toThrow(/not found/i);
  });
});
