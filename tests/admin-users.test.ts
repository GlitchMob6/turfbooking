import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDbRuntime, resetDbRuntimeForTests } from "@/db";
import { bootstrapDatabase } from "@/db/bootstrap";
import {
  adminUsers,
  marketplaceBookings,
  sessions,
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
import { submitBookingRequest } from "@/lib/marketplace/booking-lifecycle";
import { getVenueAvailabilitySummaries } from "@/lib/marketplace/featured-slots";
import {
  addCalendarDays,
  formatDateInTimezone,
  venueLocalMinuteToUtc,
} from "@/lib/marketplace/timezone";

const mockAdmin = {
  id: "",
  email: "super@byt.test",
  name: "Super Admin",
  role: "SUPER_ADMIN" as const,
};

vi.mock("@/lib/admin-auth", () => ({
  getCurrentAdmin: vi.fn(async () => (mockAdmin.id ? mockAdmin : null)),
}));

describe("Super Admin User Database, Remove User & Batched Availability", () => {
  const prevDir = process.env.PGLITE_DATA_DIR;
  const prevDb = process.env.DATABASE_URL;

  beforeEach(async () => {
    delete process.env.DATABASE_URL;
    process.env.PGLITE_DATA_DIR = "memory://";
    await resetDbRuntimeForTests();
    const runtime = await getDbRuntime();
    await bootstrapDatabase(runtime);
    const db = runtime.db;
    const [sa] = await db
      .insert(adminUsers)
      .values({
        email: "sa-users@byt.test",
        name: "Super Admin",
        role: "SUPER_ADMIN",
        passwordHash: hashPassword("StrongPass123!"),
      })
      .returning();
    mockAdmin.id = sa!.id;
    mockAdmin.email = sa!.email;
  });

  afterEach(async () => {
    await resetDbRuntimeForTests();
    if (prevDir !== undefined) process.env.PGLITE_DATA_DIR = prevDir;
    else delete process.env.PGLITE_DATA_DIR;
    if (prevDb !== undefined) process.env.DATABASE_URL = prevDb;
  });

  it("hard-deletes a user with zero booking history and clears sessions", async () => {
    const db = (await getDbRuntime()).db;
    const [u] = await db
      .insert(users)
      .values({
        username: "New Player",
        email: "newplayer@example.com",
        phoneE164: "+919999000111",
        authProvider: "GOOGLE",
      })
      .returning();
    await db.insert(sessions).values({
      subjectType: "USER",
      subjectId: u!.id,
      tokenHash: `tok-${u!.id}`,
      authKind: "COOKIE",
      expiresAt: new Date(Date.now() + 86_400_000),
    });

    const { DELETE } = await import("@/app/api/admin/users/[id]/route");
    const res = await DELETE(
      new Request(`http://localhost/api/admin/users/${u!.id}`, {
        method: "DELETE",
        headers: { origin: "http://localhost", host: "localhost" },
      }),
      { params: Promise.resolve({ id: u!.id }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.mode).toBe("HARD_DELETE");

    expect(
      (await db.select().from(users).where(eq(users.id, u!.id))).length
    ).toBe(0);
    expect(
      (await db.select().from(sessions).where(eq(sessions.subjectId, u!.id)))
        .length
    ).toBe(0);
  });

  it("blocks active bookings with 409, anonymizes PII when forced, and batches availability", async () => {
    const db = (await getDbRuntime()).db;
    const { cricketSportId } = await seedMarketplaceDefaults(db);
    const [ownerAdmin] = await db
      .insert(adminUsers)
      .values({
        email: "owner-u@byt.test",
        name: "Owner",
        role: "OWNER",
        passwordHash: hashPassword("StrongPass123!"),
      })
      .returning();
    const owner = await createOwnerAccount(
      db,
      { id: mockAdmin.id, role: "SUPER_ADMIN" },
      { adminUserId: ownerAdmin!.id, businessName: "User Test Turf" }
    );
    const venue = await registerVenue(
      db,
      { id: mockAdmin.id, role: "SUPER_ADMIN" },
      {
        ownerId: owner.id,
        slug: "user-test-turf",
        name: "User Test Turf",
        slotStepMinutes: 60,
        reservationFeeMode: "NONE",
      }
    );
    const res = await createVenueResource(
      db,
      { id: mockAdmin.id, role: "SUPER_ADMIN" },
      {
        venueId: venue.id,
        sportId: cricketSportId,
        code: "G1",
        name: "Ground 1",
      }
    );
    const pkg = await createVenuePackage(
      db,
      { id: mockAdmin.id, role: "SUPER_ADMIN" },
      {
        venueId: venue.id,
        code: "SINGLE-G1",
        name: "Ground 1",
        resourceIds: [res.id],
      }
    );
    await db.insert(venueSchedules).values({
      venueId: venue.id,
      dayOfWeek: null,
      openMinuteOfDay: 300,
      totalOperatingMinutes: 1200,
      isClosed: false,
    });
    await db.insert(venuePricingRules).values([
      {
        venueId: venue.id,
        dayType: "WEEKDAY",
        startMinute: 0,
        endMinute: 1200,
        ratePerHourPaise: 120000,
        label: "Weekday",
        isPeak: false,
      },
      {
        venueId: venue.id,
        dayType: "WEEKEND",
        startMinute: 0,
        endMinute: 1200,
        ratePerHourPaise: 120000,
        label: "Weekend",
        isPeak: false,
      },
    ]);

    const [u] = await db
      .insert(users)
      .values({
        username: "Active Player",
        email: "active@example.com",
        phoneE164: "+919876543299",
        googleSub: "gsub-123",
        authProvider: "BOTH",
      })
      .returning();

    const bd = addCalendarDays(formatDateInTimezone(new Date(), "Asia/Kolkata"), 1);
    const start = venueLocalMinuteToUtc(bd, 600, "Asia/Kolkata");
    const end = venueLocalMinuteToUtc(bd, 660, "Asia/Kolkata");

    const created = await submitBookingRequest(db, {
      venueId: venue.id,
      packageId: pkg.id,
      customerId: u!.id,
      businessDate: bd,
      startAt: start,
      endAt: end,
      payReservationFee: false,
      idempotencyKey: "idem-user-test-1",
    });

    // Verify batched availability summary works cleanly
    const summaries = await getVenueAvailabilitySummaries(
      db,
      [
        {
          id: venue.id,
          slug: venue.slug,
          timezone: "Asia/Kolkata",
          slotStepMinutes: 60,
        },
      ],
      venueLocalMinuteToUtc(bd, 540, "Asia/Kolkata")
    );
    // 540..1500 = 16 hours minus the 1 booked hour (600..660) = 15 open slots (strictly > 540 => 14)
    expect(summaries[venue.id]!.openCountToday).toBe(14);
    expect(summaries[venue.id]!.quickSlots.length).toBe(3);

    const { DELETE } = await import("@/app/api/admin/users/[id]/route");
    const blockedRes = await DELETE(
      new Request(`http://localhost/api/admin/users/${u!.id}`, {
        method: "DELETE",
        headers: { origin: "http://localhost", host: "localhost" },
      }),
      { params: Promise.resolve({ id: u!.id }) }
    );
    expect(blockedRes.status).toBe(409);

    const forcedRes = await DELETE(
      new Request(`http://localhost/api/admin/users/${u!.id}?force=true`, {
        method: "DELETE",
        headers: { origin: "http://localhost", host: "localhost" },
      }),
      { params: Promise.resolve({ id: u!.id }) }
    );
    expect(forcedRes.status).toBe(200);
    const body = await forcedRes.json();
    expect(body.mode).toBe("ANONYMIZE");

    const [afterUser] = await db.select().from(users).where(eq(users.id, u!.id));
    expect(afterUser!.username).toBe("Deleted User");
    expect(afterUser!.googleSub).toBeNull();
    expect(afterUser!.phoneE164).toContain("deleted:");
    expect(afterUser!.deletedAt).not.toBeNull();

    const [afterBooking] = await db
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, created.booking.id));
    expect(afterBooking!.customerName).toBe("Deleted User");
    expect(afterBooking!.customerPhone).toBe("");
    expect(afterBooking!.totalPaise).toBe(created.booking.totalPaise);
  });
});
