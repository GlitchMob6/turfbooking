import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { sql, eq } from "drizzle-orm";

const realPgUrl = process.env.TEST_REAL_POSTGRES_URL?.trim() || "";

/**
 * Real PostgreSQL 16 + btree_gist concurrency & migration verification suite.
 * Runs automatically in CI (when TEST_REAL_POSTGRES_URL points at postgres:16).
 * Skips cleanly when run locally without a PostgreSQL server.
 */
describe.skipIf(!realPgUrl)(
  "Real PostgreSQL 16 — btree_gist migrations & 8-case concurrency matrix",
  () => {
    let runtime: Awaited<
      ReturnType<typeof import("@/db")["getDbRuntime"]>
    >;
    let venueId = "";
    let pkgAId = "";
    let pkgBId = "";
    let pkgABId = "";
    let pkgWholeId = "";
    let customer1Id = "";
    let customer2Id = "";
    let ownerAdminId = "";
    let staffAdminId = "";

    beforeAll(async () => {
      process.env.DATABASE_URL = realPgUrl;
      const { getDbRuntime, resetDbRuntimeForTests } = await import("@/db");
      await resetDbRuntimeForTests();
      runtime = await getDbRuntime();

      const { db } = runtime;
      const { adminUsers, roleAssignments, users } = await import("@/db/schema");
      const {
        createOwnerAccount,
        createVenuePackage,
        createVenueResource,
        registerVenue,
        seedMarketplaceDefaults,
      } = await import("@/lib/marketplace/venue-service");

      const { cricketSportId } = await seedMarketplaceDefaults(db);

      const [sa] = await db
        .insert(adminUsers)
        .values({
          email: `pg-sa-${crypto.randomUUID().slice(0, 6)}@byp.test`,
          name: "PG Super Admin",
          role: "SUPER_ADMIN",
          passwordHash: "scrypt:test:hash",
        })
        .returning();
      const [oa] = await db
        .insert(adminUsers)
        .values({
          email: `pg-owner-${crypto.randomUUID().slice(0, 6)}@byp.test`,
          name: "PG Owner",
          role: "OWNER",
          passwordHash: "scrypt:test:hash",
        })
        .returning();
      const [st] = await db
        .insert(adminUsers)
        .values({
          email: `pg-staff-${crypto.randomUUID().slice(0, 6)}@byp.test`,
          name: "PG Staff",
          role: "STAFF",
          passwordHash: "scrypt:test:hash",
        })
        .returning();
      ownerAdminId = oa!.id;
      staffAdminId = st!.id;

      const owner = await createOwnerAccount(
        db,
        { id: sa!.id, role: "SUPER_ADMIN" },
        { adminUserId: ownerAdminId, businessName: "PG Arena" }
      );
      const venue = await registerVenue(
        db,
        { id: sa!.id, role: "SUPER_ADMIN" },
        {
          ownerId: owner.id,
          slug: `pg-venue-${crypto.randomUUID().slice(0, 6)}`,
          name: "PG Turf",
          city: "Nashik",
        }
      );
      venueId = venue.id;

      await db.insert(roleAssignments).values({
        adminUserId: staffAdminId,
        ownerId: owner.id,
        venueId,
        role: "STAFF",
        permissions: ["bookings.view", "checkin.qr"],
      });

      const rA = await createVenueResource(
        db,
        { id: ownerAdminId, role: "OWNER" },
        { venueId, sportId: cricketSportId, code: "A", name: "Ground A" }
      );
      const rB = await createVenueResource(
        db,
        { id: ownerAdminId, role: "OWNER" },
        { venueId, sportId: cricketSportId, code: "B", name: "Ground B" }
      );
      const rC = await createVenueResource(
        db,
        { id: ownerAdminId, role: "OWNER" },
        { venueId, sportId: cricketSportId, code: "C", name: "Ground C" }
      );

      pkgAId = (
        await createVenuePackage(
          db,
          { id: ownerAdminId, role: "OWNER" },
          { venueId, code: "PKG-A", name: "Ground A", resourceIds: [rA.id] }
        )
      ).id;
      pkgBId = (
        await createVenuePackage(
          db,
          { id: ownerAdminId, role: "OWNER" },
          { venueId, code: "PKG-B", name: "Ground B", resourceIds: [rB.id] }
        )
      ).id;
      pkgABId = (
        await createVenuePackage(
          db,
          { id: ownerAdminId, role: "OWNER" },
          {
            venueId,
            code: "PKG-AB",
            name: "Ground A+B",
            resourceIds: [rA.id, rB.id],
          }
        )
      ).id;
      pkgWholeId = (
        await createVenuePackage(
          db,
          { id: ownerAdminId, role: "OWNER" },
          {
            venueId,
            code: "PKG-ALL",
            name: "Whole Venue",
            isWholeVenue: true,
            resourceIds: [rA.id, rB.id, rC.id],
          }
        )
      ).id;

      const [c1] = await db
        .insert(users)
        .values({
          email: `pg-c1-${crypto.randomUUID().slice(0, 6)}@byp.test`,
          phoneE164: `+9198${Math.floor(10000000 + Math.random() * 89999999)}`,
          username: "PG Customer 1",
        })
        .returning();
      const [c2] = await db
        .insert(users)
        .values({
          email: `pg-c2-${crypto.randomUUID().slice(0, 6)}@byp.test`,
          phoneE164: `+9197${Math.floor(10000000 + Math.random() * 89999999)}`,
          username: "PG Customer 2",
        })
        .returning();
      customer1Id = c1!.id;
      customer2Id = c2!.id;
    });

    afterAll(async () => {
      const { resetDbRuntimeForTests } = await import("@/db");
      await resetDbRuntimeForTests();
    });

    it("has btree_gist exclusion constraint active on resource_allocations", async () => {
      expect(runtime.driver).toBe("postgres");
      expect(runtime.hasGistConstraint).toBe(true);
      const res = await runtime.db.execute(sql`
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'resource_allocations'::regclass
          AND contype = 'x'
      `);
      expect(res.length).toBeGreaterThan(0);
    });

    it("allows exactly 1 winner across Ground A vs A, A vs Whole, and Multi vs Single races", async () => {
      const { createPendingBookingWithAllocations } = await import(
        "@/lib/marketplace/allocation"
      );

      const race = async (
        pkg1: string,
        pkg2: string,
        startIso: string,
        endIso: string
      ) => {
        const make = (pkgId: string, customerId: string, tag: string) =>
          createPendingBookingWithAllocations(runtime.db, {
            bookingCode: `PG-${tag}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
            venueId,
            packageId: pkgId,
            customerId,
            customerName: tag,
            customerPhone: "+919800000000",
            venueTimezone: "Asia/Kolkata",
            businessDate: startIso.slice(0, 10),
            startAt: new Date(startIso),
            endAt: new Date(endIso),
            totalPaise: 100000,
          });
        return Promise.allSettled([
          make(pkg1, customer1Id, "C1"),
          make(pkg2, customer2Id, "C2"),
        ]);
      };

      const r1 = await race(
        pkgAId,
        pkgAId,
        "2027-01-10T10:00:00.000Z",
        "2027-01-10T11:00:00.000Z"
      );
      expect(r1.filter((x) => x.status === "fulfilled")).toHaveLength(1);

      const r2 = await race(
        pkgAId,
        pkgWholeId,
        "2027-01-10T12:00:00.000Z",
        "2027-01-10T13:00:00.000Z"
      );
      expect(r2.filter((x) => x.status === "fulfilled")).toHaveLength(1);

      const r3 = await race(
        pkgABId,
        pkgBId,
        "2027-01-10T14:00:00.000Z",
        "2027-01-10T15:00:00.000Z"
      );
      expect(r3.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    });

    it("handles concurrent approval vs cancel, expired hold reclaim, and concurrent QR double check-in", async () => {
      const { marketplaceBookings, resourceAllocations } = await import(
        "@/db/schema"
      );
      const { createPendingBookingWithAllocations } = await import(
        "@/lib/marketplace/allocation"
      );
      const { approveBookingRequest, checkInBooking, cancelBookingByCustomer } =
        await import("@/lib/marketplace/booking-lifecycle");

      // Expired hold vs new request on same slot
      const expired = await createPendingBookingWithAllocations(runtime.db, {
        bookingCode: `PG-EXP-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
        venueId,
        packageId: pkgAId,
        customerId: customer1Id,
        customerName: "Exp",
        customerPhone: "+919800000001",
        venueTimezone: "Asia/Kolkata",
        businessDate: "2027-01-11",
        startAt: new Date("2027-01-11T10:00:00.000Z"),
        endAt: new Date("2027-01-11T11:00:00.000Z"),
        totalPaise: 100000,
      });
      await runtime.db
        .update(resourceAllocations)
        .set({ isActive: false })
        .where(eq(resourceAllocations.bookingId, expired.bookingId));
      await runtime.db
        .update(marketplaceBookings)
        .set({ status: "PAYMENT_FAILED" })
        .where(eq(marketplaceBookings.id, expired.bookingId));

      const reclaimed = await createPendingBookingWithAllocations(runtime.db, {
        bookingCode: `PG-NEW-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
        venueId,
        packageId: pkgAId,
        customerId: customer2Id,
        customerName: "New",
        customerPhone: "+919800000002",
        venueTimezone: "Asia/Kolkata",
        businessDate: "2027-01-11",
        startAt: new Date("2027-01-11T10:00:00.000Z"),
        endAt: new Date("2027-01-11T11:00:00.000Z"),
        totalPaise: 100000,
      });
      expect(reclaimed.bookingId).toBeTruthy();

      // Concurrent approve vs customer cancel: strictly one terminal/approved state wins
      const raceRes = await Promise.allSettled([
        approveBookingRequest(
          runtime.db,
          { id: ownerAdminId, role: "OWNER" },
          { bookingId: reclaimed.bookingId }
        ),
        cancelBookingByCustomer(runtime.db, {
          customerId: customer2Id,
          bookingId: reclaimed.bookingId,
        }),
      ]);
      expect(raceRes.filter((x) => x.status === "fulfilled")).toHaveLength(1);

      // Concurrent check-in double scan: strictly 1 wins
      const checkedCandidate = await createPendingBookingWithAllocations(
        runtime.db,
        {
          bookingCode: `PG-CHK-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
          venueId,
          packageId: pkgBId,
          customerId: customer1Id,
          customerName: "CheckIn",
          customerPhone: "+919800000001",
          venueTimezone: "Asia/Kolkata",
          businessDate: "2027-01-12",
          startAt: new Date(Date.now() + 10 * 60_000),
          endAt: new Date(Date.now() + 70 * 60_000),
          totalPaise: 100000,
        }
      );
      await runtime.db
        .update(marketplaceBookings)
        .set({ status: "APPROVED" })
        .where(eq(marketplaceBookings.id, checkedCandidate.bookingId));

      const doubleScan = await Promise.allSettled([
        checkInBooking(
          runtime.db,
          { id: staffAdminId, role: "STAFF" },
          { bookingId: checkedCandidate.bookingId }
        ),
        checkInBooking(
          runtime.db,
          { id: staffAdminId, role: "STAFF" },
          { bookingId: checkedCandidate.bookingId }
        ),
      ]);
      expect(doubleScan.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    });
  }
);
