import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";

process.env.PGLITE_DATA_DIR = "memory://";
process.env.DATABASE_URL = "";
process.env.CASHFREE_MOCK_MODE = "true";

import { getDbRuntime, resetDbRuntimeForTests } from "@/db";
import {
  adminUsers,
  marketplaceBookings,
  users,
  venuePricingRules,
  venueSchedules,
  venues,
} from "@/db/schema";
import { deleteCustomerAccountSafely } from "@/lib/marketplace/auth-guard";
import {
  approveBookingRequest,
  cancelBookingByCustomer,
  submitBookingRequest,
} from "@/lib/marketplace/booking-lifecycle";
import {
  getPublicPlatformConfig,
  getVenueAvailability,
  searchPublicVenues,
} from "@/lib/marketplace/discovery-service";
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

describe("Bookyourplace (BYT) Phase 4 — Discovery, Package Availability & Account Deletion", () => {
  let saId = "";
  let ownerUserId = "";
  let custId = "";
  let venueHighId = "";
  let venueLowId = "";
  let pkgSingle1 = "";
  let pkgWhole = "";

  const baseNow = new Date("2026-12-26T06:00:00.000Z");

  beforeAll(async () => {
    const { db } = await getDbRuntime();
    const { cricketSportId } = await seedMarketplaceDefaults(db);

    const [sa] = await db
      .insert(adminUsers)
      .values({ email: "api.sa@byt.test", name: "SA", role: "SUPER_ADMIN", passwordHash: "scrypt:test:hash" })
      .returning();
    const [ow] = await db
      .insert(adminUsers)
      .values({ email: "api.ow@byt.test", name: "Owner", role: "OWNER", passwordHash: "scrypt:test:hash" })
      .returning();
    saId = sa!.id;
    ownerUserId = ow!.id;

    const owner = await createOwnerAccount(db, { id: saId, role: "SUPER_ADMIN" }, {
      adminUserId: ownerUserId,
      businessName: "BYT Discovery Group",
    });

    const vHigh = await registerVenue(db, { id: saId, role: "SUPER_ADMIN" }, {
      ownerId: owner.id,
      slug: "alpha-cricket-hub",
      name: "Alpha Cricket Hub",
      city: "Pune",
      locality: "Baner",
      timezone: "Asia/Kolkata",
    });
    const vLow = await registerVenue(db, { id: saId, role: "SUPER_ADMIN" }, {
      ownerId: owner.id,
      slug: "beta-cricket-zone",
      name: "Beta Cricket Zone",
      city: "Pune",
      locality: "Wakad",
      timezone: "Asia/Kolkata",
    });
    venueHighId = vHigh.id;
    venueLowId = vLow.id;

    await db
      .update(venues)
      .set({ ratingAvg: "4.90", ratingCount: 50, amenities: ["Floodlights", "Parking"], lat: "18.5590", lng: "73.7868" })
      .where(eq(venues.id, venueHighId));
    await db
      .update(venues)
      .set({ ratingAvg: "3.80", ratingCount: 12, amenities: ["Parking"], lat: "18.5980", lng: "73.7620" })
      .where(eq(venues.id, venueLowId));

    for (const vid of [venueHighId, venueLowId]) {
      await db.insert(venueSchedules).values({
        venueId: vid,
        dayOfWeek: null,
        openMinuteOfDay: 330,
        totalOperatingMinutes: 1200,
      });
      await db.insert(venuePricingRules).values([
        { venueId: vid, dayType: "WEEKDAY", startMinute: 0, endMinute: 1200, ratePerHourPaise: 90000, label: "Std", isPeak: false },
        { venueId: vid, dayType: "WEEKEND", startMinute: 0, endMinute: 1200, ratePerHourPaise: 110000, label: "Wknd", isPeak: false },
      ]);
    }

    const r1 = await createVenueResource(db, { id: saId, role: "SUPER_ADMIN" }, {
      venueId: venueHighId,
      sportId: cricketSportId,
      code: "G1",
      name: "Ground 1",
    });
    const r2 = await createVenueResource(db, { id: saId, role: "SUPER_ADMIN" }, {
      venueId: venueHighId,
      sportId: cricketSportId,
      code: "G2",
      name: "Ground 2",
    });
    await createVenueResource(db, { id: saId, role: "SUPER_ADMIN" }, {
      venueId: venueLowId,
      sportId: cricketSportId,
      code: "B1",
      name: "Box 1",
    });

    pkgSingle1 = (
      await createVenuePackage(db, { id: saId, role: "SUPER_ADMIN" }, {
        venueId: venueHighId,
        code: "S-G1",
        name: "Ground 1",
        resourceIds: [r1.id],
      })
    ).id;
    pkgWhole = (
      await createVenuePackage(db, { id: saId, role: "SUPER_ADMIN" }, {
        venueId: venueHighId,
        code: "WHOLE",
        name: "Whole Venue",
        isWholeVenue: true,
        resourceIds: [],
      })
    ).id;
    expect(r2.id).toBeTruthy();

    const [c] = await db
      .insert(users)
      .values({ phoneE164: "+919300000001", username: "DiscoveryUser" })
      .returning();
    custId = c!.id;
  });

  afterAll(async () => {
    await resetDbRuntimeForTests();
  });

  it("returns BYT public platform config with Cashfree & highest-rated default sort", async () => {
    const { db } = await getDbRuntime();
    const cfg = await getPublicPlatformConfig(db);
    expect(cfg.brandName).toBe("Bookyourplace");
    expect(cfg.shortName).toBe("BYT");
    expect(cfg.mvpSport).toBe("cricket");
    expect(cfg.discovery.defaultSort).toBe("rating_desc");
    expect(cfg.payments.provider).toBe("CASHFREE");
    expect(cfg.policies.platformCommissionPercent).toBe(2);
  });

  it("discovers venues sorted highest-rated first by default and supports manual city/amenity filters", async () => {
    const { db } = await getDbRuntime();

    const all = await searchPublicVenues(db, { city: "Pune" });
    expect(all.items).toHaveLength(2);
    expect(all.items[0]!.slug).toBe("alpha-cricket-hub"); // 4.90 before 3.80

    const filtered = await searchPublicVenues(db, {
      city: "Pune",
      amenities: ["Floodlights"],
    });
    expect(filtered.items).toHaveLength(1);
    expect(filtered.items[0]!.slug).toBe("alpha-cricket-hub");
  });

  it("marks Whole Venue package unavailable when a single underlying ground is PENDING_APPROVAL", async () => {
    const { db } = await getDbRuntime();
    const dateStr = addCalendarDays(formatDateInTimezone(baseNow, "Asia/Kolkata"), 2);
    const startAt = venueLocalMinuteToUtc(dateStr, 600, "Asia/Kolkata"); // 10:00 IST (offset 270m from 05:30)
    const endAt = venueLocalMinuteToUtc(dateStr, 660, "Asia/Kolkata");

    await submitBookingRequest(db, {
      customerId: custId,
      venueId: venueHighId,
      packageId: pkgSingle1,
      businessDate: dateStr,
      startAt,
      endAt,
      payReservationFee: false,
      now: baseNow,
    });

    const avail = await getVenueAvailability(db, "alpha-cricket-hub", dateStr, baseNow);
    const whole = avail.packages.find((p) => p.id === pkgWhole)!;
    const slotIdx = avail.slotsMeta.findIndex((s) => s.offsetMinutes === 270);
    expect(whole.slotStatuses[slotIdx]).toBe("PENDING_APPROVAL");
  });

  it("blocks account deletion while active booking exists, then anonymizes cleanly once cancelled", async () => {
    const { db } = await getDbRuntime();

    // Currently has the PENDING_APPROVAL booking from previous test -> BLOCKED!
    const blocked = await deleteCustomerAccountSafely(db, custId, baseNow);
    expect(blocked.deleted).toBe(false);
    if (!blocked.deleted) {
      expect(blocked.blockingBookings.length).toBeGreaterThanOrEqual(1);
      // Approve then cancel to clear obligations
      await approveBookingRequest(
        db,
        { id: ownerUserId, role: "OWNER" },
        { bookingId: blocked.blockingBookings[0]!.id, now: baseNow }
      );
      await cancelBookingByCustomer(db, {
        customerId: custId,
        bookingId: blocked.blockingBookings[0]!.id,
        now: baseNow,
      });
    }

    const ok = await deleteCustomerAccountSafely(db, custId, baseNow);
    expect(ok.deleted).toBe(true);

    const [u] = await db.select().from(users).where(eq(users.id, custId));
    expect(u!.username).toBe("Deleted User");
    expect(u!.phoneE164).toBe(`deleted:${custId}`);
    expect(u!.deletedAt).not.toBeNull();

    // Financial/booking record preserved with anonymized PII
    const bks = await db
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.customerId, custId));
    expect(bks.length).toBeGreaterThanOrEqual(1);
    expect(bks[0]!.customerName).toBe("Deleted User");
    expect(bks[0]!.customerPhone).toBe("");
  });

  it("supports 20 x 1-hr slots (05:00–01:00) where booking 6–8 leaves 8–9 open for another customer", async () => {
    const { db } = await getDbRuntime();
    const { cricketSportId } = await seedMarketplaceDefaults(db);

    const [sa] = await db
      .select()
      .from(adminUsers)
      .where(eq(adminUsers.id, saId));
    const owner = await createOwnerAccount(
      db,
      { id: sa!.id, role: "SUPER_ADMIN" },
      { adminUserId: ownerUserId, businessName: "Hourly Turf Group" }
    );
    const hourlyVenue = await registerVenue(
      db,
      { id: sa!.id, role: "SUPER_ADMIN" },
      {
        ownerId: owner.id,
        slug: "hourly-cricket-arena",
        name: "Hourly Cricket Arena",
        city: "Pune",
        timezone: "Asia/Kolkata",
      }
    );
    await db
      .update(venues)
      .set({ slotStepMinutes: 60, minBookingMinutes: 60 })
      .where(eq(venues.id, hourlyVenue.id));
    await db.insert(venueSchedules).values({
      venueId: hourlyVenue.id,
      dayOfWeek: null,
      openMinuteOfDay: 300, // 05:00
      totalOperatingMinutes: 1200, // 20 x 1-hr slots -> 01:00
    });
    await db.insert(venuePricingRules).values([
      { venueId: hourlyVenue.id, dayType: "WEEKDAY", startMinute: 0, endMinute: 1200, ratePerHourPaise: 100000, label: "Std", isPeak: false },
      { venueId: hourlyVenue.id, dayType: "WEEKEND", startMinute: 0, endMinute: 1200, ratePerHourPaise: 120000, label: "Wknd", isPeak: false },
    ]);
    const res1 = await createVenueResource(db, { id: saId, role: "SUPER_ADMIN" }, {
      venueId: hourlyVenue.id,
      sportId: cricketSportId,
      code: "H1",
      name: "Ground H1",
    });
    const pkg1 = await createVenuePackage(db, { id: saId, role: "SUPER_ADMIN" }, {
      venueId: hourlyVenue.id,
      code: "PKG-H1",
      name: "Ground H1",
      resourceIds: [res1.id],
    });
    const [p1] = await db.insert(users).values({ phoneE164: "+919300000091", username: "EarlyBird" }).returning();
    const [p2] = await db.insert(users).values({ phoneE164: "+919300000092", username: "EightAmPlayer" }).returning();

    const dateStr = addCalendarDays(formatDateInTimezone(baseNow, "Asia/Kolkata"), 2);
    const availBefore = await getVenueAvailability(db, "hourly-cricket-arena", dateStr, baseNow);
    expect(availBefore.slotsMeta).toHaveLength(20);

    // User 1 books 06:00–08:00 (2 blocks: indices 1 and 2)
    await submitBookingRequest(db, {
      customerId: p1!.id,
      venueId: hourlyVenue.id,
      packageId: pkg1.id,
      businessDate: dateStr,
      startAt: venueLocalMinuteToUtc(dateStr, 360, "Asia/Kolkata"),
      endAt: venueLocalMinuteToUtc(dateStr, 480, "Asia/Kolkata"),
      payReservationFee: false,
      now: baseNow,
    });

    const availAfter = await getVenueAvailability(db, "hourly-cricket-arena", dateStr, baseNow);
    const pkgAvail = availAfter.packages.find((p) => p.id === pkg1.id)!;
    expect(pkgAvail.slotStatuses[0]).toBe("AVAILABLE"); // 5–6
    expect(pkgAvail.slotStatuses[1]).toBe("PENDING_APPROVAL"); // 6–7
    expect(pkgAvail.slotStatuses[2]).toBe("PENDING_APPROVAL"); // 7–8
    expect(pkgAvail.slotStatuses[3]).toBe("AVAILABLE"); // 8–9 stays OPEN!

    // User 2 can book 08:00–09:00 cleanly with zero overlap
    const b2 = await submitBookingRequest(db, {
      customerId: p2!.id,
      venueId: hourlyVenue.id,
      packageId: pkg1.id,
      businessDate: dateStr,
      startAt: venueLocalMinuteToUtc(dateStr, 480, "Asia/Kolkata"),
      endAt: venueLocalMinuteToUtc(dateStr, 540, "Asia/Kolkata"),
      payReservationFee: false,
      now: baseNow,
    });
    expect(b2.booking.durationMinutes).toBe(60);
    expect(b2.booking.status).toBe("PENDING_APPROVAL");
  });
});
