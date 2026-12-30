import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { eq } from "drizzle-orm";
import { getDbRuntime, resetDbRuntimeForTests } from "@/db";
import { bootstrapDatabase } from "@/db/bootstrap";
import {
  adminUsers,
  marketplaceBookings,
  resourceAllocations,
  users,
  venuePricingRules,
  venueSchedules,
} from "@/db/schema";
import { hashPassword } from "@/lib/crypto";
import {
  createOwnerAccount,
  createVenuePackage,
  createVenueResource,
  registerVenue,
  seedMarketplaceDefaults,
} from "@/lib/marketplace/venue-service";
import {
  submitBookingRequest,
  markReservationFeeCaptured,
} from "@/lib/marketplace/booking-lifecycle";
import { releaseBookingAllocations } from "@/lib/marketplace/allocation";
import {
  addCalendarDays,
  formatDateInTimezone,
  venueLocalMinuteToUtc,
} from "@/lib/marketplace/timezone";

describe("Checkout payment verification & late-capture safety", () => {
  const prevDir = process.env.PGLITE_DATA_DIR;
  const prevDb = process.env.DATABASE_URL;

  beforeEach(async () => {
    delete process.env.DATABASE_URL;
    process.env.PGLITE_DATA_DIR = "memory://";
    await resetDbRuntimeForTests();
  });

  afterEach(async () => {
    await resetDbRuntimeForTests();
    if (prevDir !== undefined) process.env.PGLITE_DATA_DIR = prevDir;
    else delete process.env.PGLITE_DATA_DIR;
    if (prevDb !== undefined) process.env.DATABASE_URL = prevDb;
  });

  async function seedFixture() {
    const runtime = await getDbRuntime();
    await bootstrapDatabase(runtime);
    const db = runtime.db;
    const { cricketSportId } = await seedMarketplaceDefaults(db);

    const [sa] = await db
      .insert(adminUsers)
      .values({
        email: "sa-pay@byt.test",
        name: "SA",
        role: "SUPER_ADMIN",
        passwordHash: hashPassword("StrongPass123!"),
      })
      .returning();
    const [ownerAdmin] = await db
      .insert(adminUsers)
      .values({
        email: "owner-pay@byt.test",
        name: "Owner",
        role: "OWNER",
        passwordHash: hashPassword("StrongPass123!"),
      })
      .returning();
    const owner = await createOwnerAccount(db, { id: sa!.id, role: "SUPER_ADMIN" }, {
      adminUserId: ownerAdmin!.id,
      businessName: "Pay Test Arena",
    });
    const venue = await registerVenue(db, { id: sa!.id, role: "SUPER_ADMIN" }, {
      ownerId: owner.id,
      slug: "pay-test-arena",
      name: "Pay Test Arena",
      slotStepMinutes: 60,
      reservationFeeMode: "MANDATORY",
    });
    const res = await createVenueResource(db, { id: sa!.id, role: "SUPER_ADMIN" }, {
      venueId: venue.id,
      sportId: cricketSportId,
      code: "G1",
      name: "Ground 1",
    });
    const pkg = await createVenuePackage(db, { id: sa!.id, role: "SUPER_ADMIN" }, {
      venueId: venue.id,
      code: "SINGLE-G1",
      name: "Ground 1",
      resourceIds: [res.id],
    });
    await db.insert(venueSchedules).values({
      venueId: venue.id,
      dayOfWeek: null,
      openMinuteOfDay: 300,
      totalOperatingMinutes: 1200,
      isClosed: false,
    });
    await db.insert(venuePricingRules).values({
      venueId: venue.id,
      dayType: "WEEKDAY",
      startMinute: 0,
      endMinute: 1200,
      ratePerHourPaise: 120000,
      label: "Standard",
      isPeak: false,
    });
    await db.insert(venuePricingRules).values({
      venueId: venue.id,
      dayType: "WEEKEND",
      startMinute: 0,
      endMinute: 1200,
      ratePerHourPaise: 120000,
      label: "Weekend",
      isPeak: false,
    });
    const [cust] = await db
      .insert(users)
      .values({
        phoneE164: "+919876543299",
        username: "Checkout Tester",
      })
      .returning();

    const businessDate = addCalendarDays(
      formatDateInTimezone(new Date(), "Asia/Kolkata"),
      1
    );
    const startAt = venueLocalMinuteToUtc(businessDate, 300 + 60, "Asia/Kolkata");
    const endAt = venueLocalMinuteToUtc(businessDate, 300 + 120, "Asia/Kolkata");

    return { db, venue, pkg, cust: cust!, businessDate, startAt, endAt };
  }

  it("moves PENDING_PAYMENT -> PENDING_APPROVAL (never APPROVED) on capture and deducts fee", async () => {
    const { db, venue, pkg, cust, businessDate, startAt, endAt } =
      await seedFixture();
    const { booking } = await submitBookingRequest(db, {
      customerId: cust.id,
      venueId: venue.id,
      packageId: pkg.id,
      businessDate,
      startAt,
      endAt,
      payReservationFee: true,
    });

    // Manually set a mandatory fee > 0 to exercise checkout capture
    await db
      .update(marketplaceBookings)
      .set({
        status: "PENDING_PAYMENT",
        reservationFeeStatus: "PENDING",
        reservationFeePaise: 30000,
      })
      .where(eq(marketplaceBookings.id, booking.id));

    const captured = await markReservationFeeCaptured(db, {
      bookingId: booking.id,
      paidAmountPaise: 30000,
      paymentReferenceId: "cf_test_001",
    });

    expect(captured.outcome).toBe("MOVED_TO_PENDING_APPROVAL");
    expect(captured.booking.status).toBe("PENDING_APPROVAL");
    expect(captured.booking.remainingDuePaise).toBe(90000);
  });

  it("marks REFUND_PENDING (100% refund) on late capture after payment failure & releases lock", async () => {
    const { db, venue, pkg, cust, businessDate, startAt, endAt } =
      await seedFixture();
    const { booking } = await submitBookingRequest(db, {
      customerId: cust.id,
      venueId: venue.id,
      packageId: pkg.id,
      businessDate,
      startAt,
      endAt,
      payReservationFee: true,
    });

    await db.transaction(async (tx) => {
      await releaseBookingAllocations(tx, booking.id);
      await tx
        .update(marketplaceBookings)
        .set({
          status: "PAYMENT_FAILED",
          reservationFeeStatus: "FAILED",
          reservationFeePaise: 30000,
        })
        .where(eq(marketplaceBookings.id, booking.id));
    });

    const late = await markReservationFeeCaptured(db, {
      bookingId: booking.id,
      paidAmountPaise: 30000,
      paymentReferenceId: "cf_late_001",
    });

    expect(late.outcome).toBe("LATE_CAPTURE_REFUND_PENDING");
    expect(late.booking.status).toBe("PAYMENT_FAILED");
    expect(late.booking.reservationFeeStatus).toBe("REFUND_PENDING");

    const allocs = await db
      .select()
      .from(resourceAllocations)
      .where(eq(resourceAllocations.bookingId, booking.id));
    expect(allocs.every((a) => !a.isActive)).toBe(true);
  });
});
