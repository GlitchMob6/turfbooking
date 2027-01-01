import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { and, eq, isNull, sql } from "drizzle-orm";

process.env.PGLITE_DATA_DIR = "memory://";
process.env.DATABASE_URL = "";

const mockState = vi.hoisted(() => ({
  admin: null as null | {
    id: string;
    email: string;
    name: string;
    role: "SUPER_ADMIN" | "OWNER" | "MANAGER" | "STAFF";
    sessionId: string;
  },
}));

vi.mock("@/lib/admin-auth", () => ({
  getCurrentAdmin: async () => mockState.admin,
}));

import { getDbRuntime, resetDbRuntimeForTests } from "@/db";
import {
  adminUsers,
  auditLogs,
  commissionLedger,
  disputes,
  financialLedger,
  marketplaceBookings,
  packageResources,
  receipts,
  refundAttempts,
  resourceAllocations,
  roleAssignments,
  users,
  venueHolidays,
  venuePricingRules,
  venueSchedules,
} from "@/db/schema";
import { buildDeterministicRefundId } from "@/lib/cashfree";
import { submitBookingRequest } from "@/lib/marketplace/booking-lifecycle";
import {
  getPublicVenueDetail,
  getVenueAvailability,
} from "@/lib/marketplace/discovery-service";
import { getVenueAvailabilitySummaries } from "@/lib/marketplace/featured-slots";
import {
  createOwnerAccount,
  createVenuePackage,
  createVenueResource,
  registerVenue,
  seedMarketplaceDefaults,
} from "@/lib/marketplace/venue-service";
import {
  addCalendarDays,
  formatDateInTimezone,
  venueLocalMinuteToUtc,
} from "@/lib/marketplace/timezone";
import { GET as dashboardGet } from "@/app/api/owner/dashboard/route";
import { POST as ownerCancelPost } from "@/app/api/owner/bookings/[id]/cancel/route";
import {
  DELETE as holidaysDelete,
  GET as holidaysGet,
  POST as holidaysPost,
} from "@/app/api/owner/venues/[id]/holidays/route";
import { PATCH as resourcePatch } from "@/app/api/owner/venues/[id]/resources/[resourceId]/route";
import { PATCH as packagePatch } from "@/app/api/owner/venues/[id]/packages/[packageId]/route";
import { GET as packagesGet } from "@/app/api/owner/venues/[id]/packages/route";
import { GET as ownerBookingsGet } from "@/app/api/owner/bookings/route";
import { GET as ownerFinanceGet } from "@/app/api/owner/finance/route";
import { GET as ownerVenuesGet } from "@/app/api/owner/venues/route";
import { PUT as schedulePut } from "@/app/api/owner/venues/[id]/schedules/route";
import { PATCH as venuePatch } from "@/app/api/admin/venues/[id]/route";

const SAME_ORIGIN = {
  "content-type": "application/json",
  origin: "https://bookyourplay.test",
  host: "bookyourplay.test",
};

describe("Phase 4 Batch 2 — Owner Backend APIs", () => {
  const sa = {
    id: "",
    email: "p4b2.sa@byp.test",
    name: "SA P4B2",
    role: "SUPER_ADMIN" as const,
    sessionId: "p4b2-sa",
  };
  const owner1 = {
    id: "",
    email: "p4b2.o1@byp.test",
    name: "Owner 1",
    role: "OWNER" as const,
    sessionId: "p4b2-o1",
  };
  const owner2 = {
    id: "",
    email: "p4b2.o2@byp.test",
    name: "Owner 2",
    role: "OWNER" as const,
    sessionId: "p4b2-o2",
  };
  const ownerEmpty = {
    id: "",
    email: "p4b2.oempty@byp.test",
    name: "Owner Empty",
    role: "OWNER" as const,
    sessionId: "p4b2-oe",
  };
  const mgrSchedules = {
    id: "",
    email: "p4b2.mgr@byp.test",
    name: "Manager Sched",
    role: "MANAGER" as const,
    sessionId: "p4b2-mgr",
  };
  const staff = {
    id: "",
    email: "p4b2.staff@byp.test",
    name: "Staff Basic",
    role: "STAFF" as const,
    sessionId: "p4b2-st",
  };

  let owner1Id = "";
  let owner2Id = "";
  let venue1Id = "";
  let venue2Id = "";
  let res1aId = "";
  let res1bId = "";
  let res2aId = "";
  let pkg1Id = "";
  let customerId = "";
  let futureDate = "";
  let paidBookingId = "";
  let completedBookingId = "";

  beforeAll(async () => {
    const { db } = await getDbRuntime();
    const { cricketSportId } = await seedMarketplaceDefaults(db);

    const mk = async (
      email: string,
      name: string,
      role: "SUPER_ADMIN" | "OWNER" | "MANAGER" | "STAFF"
    ) => {
      const [r] = await db
        .insert(adminUsers)
        .values({ email, name, role, passwordHash: "scrypt:test:hash" })
        .returning();
      return r!.id;
    };

    sa.id = await mk(sa.email, sa.name, "SUPER_ADMIN");
    owner1.id = await mk(owner1.email, owner1.name, "OWNER");
    owner2.id = await mk(owner2.email, owner2.name, "OWNER");
    ownerEmpty.id = await mk(ownerEmpty.email, ownerEmpty.name, "OWNER");
    mgrSchedules.id = await mk(mgrSchedules.email, mgrSchedules.name, "MANAGER");
    staff.id = await mk(staff.email, staff.name, "STAFF");

    const o1 = await createOwnerAccount(
      db,
      { id: sa.id, role: "SUPER_ADMIN" },
      { adminUserId: owner1.id, businessName: "Alpha Arena" }
    );
    const o2 = await createOwnerAccount(
      db,
      { id: sa.id, role: "SUPER_ADMIN" },
      { adminUserId: owner2.id, businessName: "Beta Arena" }
    );
    owner1Id = o1.id;
    owner2Id = o2.id;

    const v1 = await registerVenue(
      db,
      { id: sa.id, role: "SUPER_ADMIN" },
      {
        ownerId: o1.id,
        slug: "p4b2-v1",
        name: "Alpha Turf",
        city: "Nashik",
        timezone: "Asia/Kolkata",
        status: "ACTIVE",
        slotStepMinutes: 60,
        minBookingMinutes: 60,
        maxBookingMinutes: 360,
        reservationFeeMode: "MANDATORY",
      }
    );
    const v2 = await registerVenue(
      db,
      { id: sa.id, role: "SUPER_ADMIN" },
      {
        ownerId: o2.id,
        slug: "p4b2-v2",
        name: "Beta Turf",
        city: "Pune",
        timezone: "Asia/Kolkata",
        status: "ACTIVE",
        slotStepMinutes: 60,
        minBookingMinutes: 60,
        maxBookingMinutes: 360,
      }
    );
    venue1Id = v1.id;
    venue2Id = v2.id;

    const r1a = await createVenueResource(
      db,
      { id: sa.id, role: "SUPER_ADMIN" },
      { venueId: venue1Id, sportId: cricketSportId, code: "G1", name: "Pitch 1" }
    );
    const r1b = await createVenueResource(
      db,
      { id: sa.id, role: "SUPER_ADMIN" },
      { venueId: venue1Id, sportId: cricketSportId, code: "G2", name: "Pitch 2" }
    );
    const r2a = await createVenueResource(
      db,
      { id: sa.id, role: "SUPER_ADMIN" },
      { venueId: venue2Id, sportId: cricketSportId, code: "B1", name: "Beta Pitch" }
    );
    res1aId = r1a.id;
    res1bId = r1b.id;
    res2aId = r2a.id;

    const pkg1 = await createVenuePackage(
      db,
      { id: sa.id, role: "SUPER_ADMIN" },
      {
        venueId: venue1Id,
        code: "PKG1",
        name: "Pitch 1 Solo",
        resourceIds: [r1a.id],
      }
    );
    pkg1Id = pkg1.id;

    const pkg2 = await createVenuePackage(
      db,
      { id: sa.id, role: "SUPER_ADMIN" },
      {
        venueId: venue2Id,
        code: "BPKG",
        name: "Beta Solo",
        resourceIds: [r2a.id],
      }
    );

    await db.insert(venueSchedules).values([
      {
        venueId: venue1Id,
        dayOfWeek: null,
        openMinuteOfDay: 300,
        totalOperatingMinutes: 1200,
        isClosed: false,
      },
      {
        venueId: venue2Id,
        dayOfWeek: null,
        openMinuteOfDay: 300,
        totalOperatingMinutes: 1200,
        isClosed: false,
      },
    ]);

    await db.insert(venuePricingRules).values([
      {
        venueId: venue1Id,
        dayType: "WEEKDAY",
        startMinute: 0,
        endMinute: 1440,
        ratePerHourPaise: 120000,
        label: "Standard",
      },
      {
        venueId: venue1Id,
        dayType: "WEEKEND",
        startMinute: 0,
        endMinute: 1440,
        ratePerHourPaise: 150000,
        label: "Weekend",
      },
    ]);

    await db.insert(roleAssignments).values([
      {
        adminUserId: mgrSchedules.id,
        ownerId: o1.id,
        venueId: venue1Id,
        role: "MANAGER",
        permissions: ["bookings.view", "schedules.manage"],
        isActive: true,
        assignedByAdminId: sa.id,
      },
      {
        adminUserId: staff.id,
        ownerId: o1.id,
        venueId: venue1Id,
        role: "STAFF",
        permissions: ["bookings.view"],
        isActive: true,
        assignedByAdminId: sa.id,
      },
    ]);

    const [cust] = await db
      .insert(users)
      .values({
        phoneE164: "+919876543299",
        username: "P4B2 Player",
      })
      .returning();
    customerId = cust!.id;

    futureDate = addCalendarDays(formatDateInTimezone(new Date(), "Asia/Kolkata"), 3);
    const start1 = venueLocalMinuteToUtc(futureDate, 600, "Asia/Kolkata");
    const end1 = venueLocalMinuteToUtc(futureDate, 660, "Asia/Kolkata");
    const start2 = venueLocalMinuteToUtc(futureDate, 720, "Asia/Kolkata");
    const end2 = venueLocalMinuteToUtc(futureDate, 780, "Asia/Kolkata");
    const start3 = venueLocalMinuteToUtc(futureDate, 840, "Asia/Kolkata");
    const end3 = venueLocalMinuteToUtc(futureDate, 900, "Asia/Kolkata");
    const start4 = venueLocalMinuteToUtc(futureDate, 960, "Asia/Kolkata");
    const end4 = venueLocalMinuteToUtc(futureDate, 1020, "Asia/Kolkata");

    // Seed bookings covering KPI separation (gross vs collected vs pending vs expired vs refunded)
    const [bPaid] = await db
      .insert(marketplaceBookings)
      .values({
        bookingCode: "BYP-P4B2-001",
        venueId: venue1Id,
        packageId: pkg1Id,
        customerId,
        customerName: "P4B2 Player",
        customerPhone: "+919876543299",
        businessDate: futureDate,
        startAt: start1,
        endAt: end1,
        durationMinutes: 60,
        status: "APPROVED",
        subtotalPaise: 120000,
        totalPaise: 120000,
        reservationFeeMode: "MANDATORY",
        reservationFeeStatus: "PAID",
        reservationFeePaise: 20000,
        remainingDuePaise: 100000,
        collectionStatus: "DUE",
      })
      .returning();
    paidBookingId = bPaid!.id;

    await db.insert(resourceAllocations).values({
      bookingId: paidBookingId,
      venueId: venue1Id,
      resourceId: res1aId,
      startAt: start1,
      endAt: end1,
      isActive: true,
    });

    const [bCompleted] = await db
      .insert(marketplaceBookings)
      .values({
        bookingCode: "BYP-P4B2-002",
        venueId: venue1Id,
        packageId: pkg1Id,
        customerId,
        customerName: "Completed Player",
        customerPhone: "+919876543288",
        businessDate: futureDate,
        startAt: start2,
        endAt: end2,
        durationMinutes: 60,
        status: "COMPLETED",
        subtotalPaise: 120000,
        totalPaise: 120000,
        reservationFeeMode: "MANDATORY",
        reservationFeeStatus: "PAID",
        reservationFeePaise: 20000,
        remainingDuePaise: 100000,
        actualCollectedPaise: 100000,
        collectionStatus: "COLLECTED",
        collectionMethod: "UPI",
      })
      .returning();
    completedBookingId = bCompleted!.id;

    // Expired PENDING_APPROVAL + open dispute + receipt
    await db.insert(marketplaceBookings).values({
      bookingCode: "BYP-P4B2-003",
      venueId: venue1Id,
      packageId: pkg1Id,
      customerId,
      customerName: "Expired Approval",
      customerPhone: "+919876543277",
      businessDate: futureDate,
      startAt: start3,
      endAt: end3,
      durationMinutes: 60,
      status: "PENDING_APPROVAL",
      approvalDeadlineAt: new Date(Date.now() - 60_000),
      subtotalPaise: 120000,
      totalPaise: 120000,
      reservationFeeMode: "NONE",
      reservationFeeStatus: "NOT_REQUIRED",
      reservationFeePaise: 0,
      remainingDuePaise: 120000,
      collectionStatus: "DUE",
    });

    // Venue2 booking & refund (must never leak to owner1!)
    const [bV2] = await db
      .insert(marketplaceBookings)
      .values({
        bookingCode: "BYP-BETA-001",
        venueId: venue2Id,
        packageId: pkg2.id,
        customerId,
        customerName: "Beta Player",
        customerPhone: "+919876543266",
        businessDate: futureDate,
        startAt: start4,
        endAt: end4,
        durationMinutes: 60,
        status: "CANCELLED_BY_VENUE",
        subtotalPaise: 150000,
        totalPaise: 150000,
        reservationFeeMode: "MANDATORY",
        reservationFeeStatus: "REFUND_PENDING",
        reservationFeePaise: 30000,
        remainingDuePaise: 0,
        collectionStatus: "NOT_DUE",
      })
      .returning();

    await db.insert(receipts).values({
      bookingId: completedBookingId,
      venueId: venue1Id,
      bookingCode: "BYP-P4B2-002",
      totalPaise: 120000,
      reservationFeePaise: 20000,
      remainingDuePaise: 100000,
      actualCollectedPaise: 100000,
      collectionMethod: "UPI",
      variancePaise: 0,
      customerAckStatus: "ACKNOWLEDGED",
    });

    await db.insert(disputes).values({
      bookingId: completedBookingId,
      venueId: venue1Id,
      ownerId: owner1Id,
      customerId,
      category: "RECEIPT_ERROR",
      description: "Need clarification on line item amount.",
      status: "OPEN",
    });

    await db.insert(commissionLedger).values([
      {
        ownerId: owner1Id,
        venueId: venue1Id,
        bookingId: completedBookingId,
        entryType: "ACCRUAL",
        rateBps: 200,
        baseAmountPaise: 120000,
        amountPaise: 2400,
        reason: "2% on completed total collected",
        actorType: "SYSTEM",
      },
      {
        ownerId: owner1Id,
        entryType: "SETTLEMENT_RECEIVED",
        rateBps: 0,
        baseAmountPaise: 0,
        amountPaise: 1000,
        reason: "Weekly UPI settlement",
        actorType: "SUPER_ADMIN",
        actorId: sa.id,
      },
    ]);

    await db.insert(refundAttempts).values({
      refundId: "rfnd_beta_leak_test",
      bookingId: bV2!.id,
      orderId: "BYP-BETA-001-FEE",
      amountPaise: 30000,
      currency: "INR",
      reason: "Beta refund must stay isolated",
      status: "PENDING",
      attempts: 0,
    });
  });

  afterAll(async () => {
    mockState.admin = null;
    await resetDbRuntimeForTests();
  });

  it("computes real integer-paise dashboard KPIs separating gross vs collected & enforces tenant isolation", async () => {
    mockState.admin = owner1;
    const res = await dashboardGet(
      new Request(`https://bookyourplay.test/api/owner/dashboard?venueId=${venue1Id}`, {
        headers: SAME_ORIGIN,
      })
    );
    expect(res.status).toBe(200);
    const data = await res.json();

    expect(data.bookings.totalCount).toBe(3);
    expect(data.bookings.approvedCount).toBe(1);
    expect(data.bookings.completedCount).toBe(1);
    expect(data.bookings.expiredApprovalPendingCount).toBe(1);
    expect(data.bookings.pendingApprovalCount).toBe(0);

    // Gross (3 active/completed * 120000) !== Collected (20000 + 20000 fees + 100000 venue)
    expect(data.revenue.grossBookingValuePaise).toBe(360000);
    expect(data.revenue.collectedOnlineFeesPaise).toBe(40000);
    expect(data.revenue.collectedAtVenuePaise).toBe(100000);
    expect(data.revenue.totalCollectedPaise).toBe(140000);
    expect(data.revenue.pendingCollectionPaise).toBe(100000);
    expect(data.disputes.openCount).toBe(1);
    expect(data.commissionBalance).toEqual({
      ownerId: owner1Id,
      accruedPaise: 2400,
      adjustmentsPaise: 0,
      settledPaise: 1000,
      balanceDuePaise: 1400,
    });

    // Cross-owner access blocked
    const cross = await dashboardGet(
      new Request(`https://bookyourplay.test/api/owner/dashboard?venueId=${venue2Id}`, {
        headers: SAME_ORIGIN,
      })
    );
    expect(cross.status).toBe(403);

    // Manager gets bookings KPIs but NOT revenue (without finance.view) or owner commissionBalance
    mockState.admin = mgrSchedules;
    const mgrRes = await dashboardGet(
      new Request(`https://bookyourplay.test/api/owner/dashboard?venueId=${venue1Id}`, {
        headers: SAME_ORIGIN,
      })
    );
    expect(mgrRes.status).toBe(200);
    const mgrData = await mgrRes.json();
    expect(mgrData.bookings.totalCount).toBe(3);
    expect(mgrData.revenue).toBeNull();
    expect(mgrData.commissionBalance).toBeNull();

    // Staff without venueId blocked
    mockState.admin = staff;
    const staffRes = await dashboardGet(
      new Request("https://bookyourplay.test/api/owner/dashboard", {
        headers: SAME_ORIGIN,
      })
    );
    expect(staffRes.status).toBe(403);

    // Owner with zero venues gets clean zeroed response
    mockState.admin = ownerEmpty;
    const emptyRes = await dashboardGet(
      new Request("https://bookyourplay.test/api/owner/dashboard", {
        headers: SAME_ORIGIN,
      })
    );
    expect(emptyRes.status).toBe(200);
    const emptyData = await emptyRes.json();
    expect(emptyData.venues).toEqual([]);
    expect(emptyData.revenue.grossBookingValuePaise).toBe(0);
    expect(emptyData.revenue.totalCollectedPaise).toBe(0);
  });

  it("cancels paid booking by venue, releases allocations, queues refund_attempts & writes audit log", async () => {
    const { db } = await getDbRuntime();

    // Cross-owner cancel blocked
    mockState.admin = owner2;
    const cross = await ownerCancelPost(
      new Request(`https://bookyourplay.test/api/owner/bookings/${paidBookingId}/cancel`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ reason: "Cross owner attempt" }),
      }),
      { params: Promise.resolve({ id: paidBookingId }) }
    );
    expect(cross.status).toBe(403);

    // Staff without bookings.manage blocked
    mockState.admin = staff;
    const staffDeny = await ownerCancelPost(
      new Request(`https://bookyourplay.test/api/owner/bookings/${paidBookingId}/cancel`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ reason: "Staff attempt" }),
      }),
      { params: Promise.resolve({ id: paidBookingId }) }
    );
    expect(staffDeny.status).toBe(403);

    // Valid owner cancel
    mockState.admin = owner1;
    const ok = await ownerCancelPost(
      new Request(`https://bookyourplay.test/api/owner/bookings/${paidBookingId}/cancel`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ reason: "Emergency floodlight repair" }),
      }),
      { params: Promise.resolve({ id: paidBookingId }) }
    );
    expect(ok.status).toBe(200);
    const data = await ok.json();
    expect(data.booking.status).toBe("CANCELLED_BY_VENUE");
    expect(data.booking.reservationFeeStatus).toBe("REFUND_PENDING");
    expect(data.refundPaise).toBe(20000);
    expect(data.refundId).toBe(
      buildDeterministicRefundId(paidBookingId, "venue_cancel")
    );
    expect(data.refundId).toMatch(/_venuecancel$/);

    // Allocations released
    const allocs = await db
      .select()
      .from(resourceAllocations)
      .where(eq(resourceAllocations.bookingId, paidBookingId));
    expect(allocs.every((a) => !a.isActive)).toBe(true);

    // refund_attempts linked to financial_ledger REFUND_INITIATED_FULL
    const [ra] = await db
      .select()
      .from(refundAttempts)
      .where(eq(refundAttempts.refundId, data.refundId));
    expect(ra).toBeTruthy();
    expect(ra!.amountPaise).toBe(20000);
    expect(ra!.orderId).toBe("BYP-P4B2-001-FEE");
    expect(ra!.ledgerEntryId).toBeTruthy();

    const [ledger] = await db
      .select()
      .from(financialLedger)
      .where(eq(financialLedger.id, ra!.ledgerEntryId!));
    expect(ledger!.entryType).toBe("REFUND_INITIATED_FULL");

    const logs = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.entityType, "BOOKING"),
          eq(auditLogs.entityId, paidBookingId),
          eq(auditLogs.action, "BOOKING_CANCELLED_BY_VENUE")
        )
      );
    expect(logs.length).toBe(1);

    // Duplicate cancel rejected
    const dup = await ownerCancelPost(
      new Request(`https://bookyourplay.test/api/owner/bookings/${paidBookingId}/cancel`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ reason: "Cancel again" }),
      }),
      { params: Promise.resolve({ id: paidBookingId }) }
    );
    expect(dup.status).toBe(409);
  });

  it("manages full-day & partial-day holidays, blocks conflicting bookings & audits deletions", async () => {
    const { db } = await getDbRuntime();
    const holidayDate = addCalendarDays(futureDate, 1);

    // Invalid calendar date rejected
    mockState.admin = mgrSchedules; // MANAGER with schedules.manage allowed!
    const badDate = await holidaysPost(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/holidays`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ holidayDate: "2027-02-31", reason: "Bad date" }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(badDate.status).toBe(400);

    // Partial-day missing times rejected
    const missingTimes = await holidaysPost(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/holidays`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          holidayDate,
          reason: "Maintenance",
          isFullDay: false,
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(missingTimes.status).toBe(400);

    // Partial-day block via venue-local minutes (18:00..20:00 IST)
    const partialRes = await holidaysPost(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/holidays`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          holidayDate,
          reason: "Turf brushing",
          isFullDay: false,
          startMinute: 1080,
          endMinute: 1200,
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(partialRes.status).toBe(201);
    const partialId = (await partialRes.json()).holiday.id as string;

    // Customer booking overlapping 18:00..19:00 is blocked!
    await expect(
      submitBookingRequest(db, {
        customerId,
        venueId: venue1Id,
        packageId: pkg1Id,
        businessDate: holidayDate,
        startAt: venueLocalMinuteToUtc(holidayDate, 1080, "Asia/Kolkata"),
        endAt: venueLocalMinuteToUtc(holidayDate, 1140, "Asia/Kolkata"),
      })
    ).rejects.toMatchObject({ status: 409, code: "RESOURCE_CONFLICT" });

    // GET lists holiday
    const listRes = await holidaysGet(
      new Request(
        `https://bookyourplay.test/api/owner/venues/${venue1Id}/holidays?from=${holidayDate}&to=${holidayDate}`,
        { headers: SAME_ORIGIN }
      ),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(listRes.status).toBe(200);
    expect((await listRes.json()).items).toHaveLength(1);

    // Cross-venue DELETE returns 404
    mockState.admin = owner2;
    const crossDel = await holidaysDelete(
      new Request(
        `https://bookyourplay.test/api/owner/venues/${venue2Id}/holidays?holidayId=${partialId}`,
        { method: "DELETE", headers: SAME_ORIGIN }
      ),
      { params: Promise.resolve({ id: venue2Id }) }
    );
    expect(crossDel.status).toBe(404);

    // Staff without schedules.manage denied
    mockState.admin = staff;
    const staffDeny = await holidaysGet(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/holidays`, {
        headers: SAME_ORIGIN,
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(staffDeny.status).toBe(403);

    // Valid DELETE removes row and writes audit log
    mockState.admin = mgrSchedules;
    const delOk = await holidaysDelete(
      new Request(
        `https://bookyourplay.test/api/owner/venues/${venue1Id}/holidays?holidayId=${partialId}`,
        { method: "DELETE", headers: SAME_ORIGIN }
      ),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(delOk.status).toBe(200);

    const remaining = await db
      .select()
      .from(venueHolidays)
      .where(eq(venueHolidays.id, partialId));
    expect(remaining).toHaveLength(0);

    const delLogs = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.entityId, venue1Id),
          eq(auditLogs.action, "VENUE_HOLIDAY_DELETED")
        )
      );
    expect(delLogs).toHaveLength(1);
  });

  it("updates resources and packages with uniqueness, cross-venue protection & packageResources sync", async () => {
    const { db } = await getDbRuntime();
    mockState.admin = owner1;

    // Duplicate resource code rejected (G2 already exists)
    const dupRes = await resourcePatch(
      new Request(
        `https://bookyourplay.test/api/owner/venues/${venue1Id}/resources/${res1aId}`,
        {
          method: "PATCH",
          headers: SAME_ORIGIN,
          body: JSON.stringify({ code: "G2" }),
        }
      ),
      { params: Promise.resolve({ id: venue1Id, resourceId: res1aId }) }
    );
    expect(dupRes.status).toBe(409);

    // Valid resource update
    const okRes = await resourcePatch(
      new Request(
        `https://bookyourplay.test/api/owner/venues/${venue1Id}/resources/${res1aId}`,
        {
          method: "PATCH",
          headers: SAME_ORIGIN,
          body: JSON.stringify({ name: "Pitch 1 Floodlit", surfaceType: "FIFA Turf" }),
        }
      ),
      { params: Promise.resolve({ id: venue1Id, resourceId: res1aId }) }
    );
    expect(okRes.status).toBe(200);
    expect((await okRes.json()).resource.name).toBe("Pitch 1 Floodlit");

    // Cross-venue resource PATCH returns 404
    const crossRes = await resourcePatch(
      new Request(
        `https://bookyourplay.test/api/owner/venues/${venue1Id}/resources/${res2aId}`,
        {
          method: "PATCH",
          headers: SAME_ORIGIN,
          body: JSON.stringify({ name: "Hijack" }),
        }
      ),
      { params: Promise.resolve({ id: venue1Id, resourceId: res2aId }) }
    );
    expect(crossRes.status).toBe(404);

    // Package rejecting empty resources when not whole-venue
    const emptyPkg = await packagePatch(
      new Request(
        `https://bookyourplay.test/api/owner/venues/${venue1Id}/packages/${pkg1Id}`,
        {
          method: "PATCH",
          headers: SAME_ORIGIN,
          body: JSON.stringify({ isWholeVenue: false, resourceIds: [] }),
        }
      ),
      { params: Promise.resolve({ id: venue1Id, packageId: pkg1Id }) }
    );
    expect(emptyPkg.status).toBe(400);

    // Package rejecting foreign venue resourceId
    const crossPkg = await packagePatch(
      new Request(
        `https://bookyourplay.test/api/owner/venues/${venue1Id}/packages/${pkg1Id}`,
        {
          method: "PATCH",
          headers: SAME_ORIGIN,
          body: JSON.stringify({ resourceIds: [res2aId] }),
        }
      ),
      { params: Promise.resolve({ id: venue1Id, packageId: pkg1Id }) }
    );
    expect(crossPkg.status).toBe(403);

    // Package swap resources to [res1aId, res1bId]
    const swapPkg = await packagePatch(
      new Request(
        `https://bookyourplay.test/api/owner/venues/${venue1Id}/packages/${pkg1Id}`,
        {
          method: "PATCH",
          headers: SAME_ORIGIN,
          body: JSON.stringify({
            name: "Both Pitches Bundle",
            bundleMultiplier: 0.9,
            resourceIds: [res1aId, res1bId],
          }),
        }
      ),
      { params: Promise.resolve({ id: venue1Id, packageId: pkg1Id }) }
    );
    expect(swapPkg.status).toBe(200);
    const swapData = await swapPkg.json();
    expect(swapData.resourceIds).toHaveLength(2);

    const links = await db
      .select()
      .from(packageResources)
      .where(eq(packageResources.packageId, pkg1Id));
    expect(links).toHaveLength(2);

    // Additive GET /api/owner/venues/[id]/packages returns resourceIds[]
    const listPkgsRes = await packagesGet(
      new Request(
        `https://bookyourplay.test/api/owner/venues/${venue1Id}/packages`,
        { headers: SAME_ORIGIN }
      ),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(listPkgsRes.status).toBe(200);
    const listPkgsData = await listPkgsRes.json();
    const pkg1Item = listPkgsData.items.find(
      (p: { id: string }) => p.id === pkg1Id
    );
    expect(pkg1Item).toBeTruthy();
    expect(new Set(pkg1Item.resourceIds)).toEqual(new Set([res1aId, res1bId]));
  });

  it("filters/paginates owner bookings with packageName/receipt/dispute/expiry flags", async () => {
    mockState.admin = owner1;

    const badStatus = await ownerBookingsGet(
      new Request(
        `https://bookyourplay.test/api/owner/bookings?venueId=${venue1Id}&status=MADE_UP`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(badStatus.status).toBe(400);

    // limit > 100 clamped to 100
    const allRes = await ownerBookingsGet(
      new Request(
        `https://bookyourplay.test/api/owner/bookings?venueId=${venue1Id}&limit=500`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(allRes.status).toBe(200);
    const allData = await allRes.json();
    expect(allData.limit).toBe(100);
    expect(allData.total).toBe(3);

    const completedItem = allData.items.find(
      (i: { id: string }) => i.id === completedBookingId
    );
    expect(completedItem.packageName).toBe("Both Pitches Bundle");
    expect(completedItem.hasReceipt).toBe(true);
    expect(completedItem.receiptAckStatus).toBe("ACKNOWLEDGED");
    expect(completedItem.hasOpenDispute).toBe(true);

    const expiredItem = allData.items.find(
      (i: { bookingCode: string }) => i.bookingCode === "BYP-P4B2-003"
    );
    expect(expiredItem.isApprovalExpired).toBe(true);

    // Status + search filter
    const filtered = await ownerBookingsGet(
      new Request(
        `https://bookyourplay.test/api/owner/bookings?venueId=${venue1Id}&status=COMPLETED,PENDING_APPROVAL&q=Completed`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(filtered.status).toBe(200);
    const fData = await filtered.json();
    expect(fData.total).toBe(1);
    expect(fData.items[0].bookingCode).toBe("BYP-P4B2-002");

    // Cross-owner denied
    mockState.admin = owner2;
    const cross = await ownerBookingsGet(
      new Request(
        `https://bookyourplay.test/api/owner/bookings?venueId=${venue1Id}`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(cross.status).toBe(403);
  });

  it("returns scoped owner finance with commissionLedger, settlements, refundAttempts & pagination", async () => {
    mockState.admin = owner1;
    const res = await ownerFinanceGet(
      new Request(
        `https://bookyourplay.test/api/owner/finance?venueId=${venue1Id}&limit=200`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.pagination.limit).toBe(100);
    expect(data.commissionBalance.balanceDuePaise).toBe(1400);
    expect(data.commissionLedger).toHaveLength(1); // accrual scoped to venue1Id
    expect(data.settlements).toHaveLength(1);
    // Only owner1's refund attempt (never owner2's BYP-BETA-001!)
    expect(data.refundAttempts).toHaveLength(1);
    expect(data.refundAttempts[0].bookingCode).toBe("BYP-P4B2-001");

    // Foreign venueId rejected
    const foreignVenue = await ownerFinanceGet(
      new Request(
        `https://bookyourplay.test/api/owner/finance?venueId=${venue2Id}`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(foreignVenue.status).toBe(403);

    // Cross-owner ownerId rejected
    const foreignOwner = await ownerFinanceGet(
      new Request(
        `https://bookyourplay.test/api/owner/finance?ownerId=${owner2Id}`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(foreignOwner.status).toBe(403);
  });

  it("UI-M3: GET /api/owner/venues returns server-authoritative canViewOwnerFinance (false for delegated OWNER & MANAGER)", async () => {
    const { db } = await getDbRuntime();

    // Direct OWNER gets canViewOwnerFinance: true
    mockState.admin = owner1;
    const directRes = await ownerVenuesGet(
      new Request("https://bookyourplay.test/api/owner/venues", {
        headers: SAME_ORIGIN,
      })
    );
    expect(directRes.status).toBe(200);
    const directItem = (await directRes.json()).items.find(
      (v: { id: string }) => v.id === venue1Id
    );
    expect(directItem?.canViewOwnerFinance).toBe(true);

    // SUPER_ADMIN gets canViewOwnerFinance: true
    mockState.admin = sa;
    const saRes = await ownerVenuesGet(
      new Request("https://bookyourplay.test/api/owner/venues", {
        headers: SAME_ORIGIN,
      })
    );
    expect(saRes.status).toBe(200);
    const saItem = (await saRes.json()).items.find(
      (v: { id: string }) => v.id === venue1Id
    );
    expect(saItem?.canViewOwnerFinance).toBe(true);

    // MANAGER gets canViewOwnerFinance: false
    mockState.admin = mgrSchedules;
    const mgrRes = await ownerVenuesGet(
      new Request("https://bookyourplay.test/api/owner/venues", {
        headers: SAME_ORIGIN,
      })
    );
    expect(mgrRes.status).toBe(200);
    const mgrItem = (await mgrRes.json()).items.find(
      (v: { id: string }) => v.id === venue1Id
    );
    expect(mgrItem?.canViewOwnerFinance).toBe(false);

    // Delegated OWNER (via role_assignments, NOT owners.adminUserId) gets false & 403 on finance
    const [delRow] = await db
      .insert(adminUsers)
      .values({
        email: "p4b3.delegated@byp.test",
        name: "Delegated Owner",
        role: "OWNER",
        passwordHash: "scrypt:test:hash",
      })
      .returning();
    await db.insert(roleAssignments).values({
      adminUserId: delRow!.id,
      ownerId: null,
      venueId: venue1Id,
      role: "OWNER",
      permissions: [],
      isActive: true,
      assignedByAdminId: sa.id,
    });
    mockState.admin = {
      id: delRow!.id,
      email: "p4b3.delegated@byp.test",
      name: "Delegated Owner",
      role: "OWNER",
      sessionId: "p4b3-del",
    };

    const delRes = await ownerVenuesGet(
      new Request("https://bookyourplay.test/api/owner/venues", {
        headers: SAME_ORIGIN,
      })
    );
    expect(delRes.status).toBe(200);
    const delItem = (await delRes.json()).items.find(
      (v: { id: string }) => v.id === venue1Id
    );
    expect(delItem?.canViewOwnerFinance).toBe(false);

    const delFin = await ownerFinanceGet(
      new Request(
        `https://bookyourplay.test/api/owner/finance?ownerId=${owner1Id}&venueId=${venue1Id}`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(delFin.status).toBe(403);
  });

  it("H-1: rolls back cancellation, allocations, ledger & audit on refund_attempts failure and retries cleanly (plus non-refundable)", async () => {
    const { db } = await getDbRuntime();
    const retryDate = addCalendarDays(futureDate, 5);
    const s1 = venueLocalMinuteToUtc(retryDate, 600, "Asia/Kolkata");
    const e1 = venueLocalMinuteToUtc(retryDate, 660, "Asia/Kolkata");
    const s2 = venueLocalMinuteToUtc(retryDate, 720, "Asia/Kolkata");
    const e2 = venueLocalMinuteToUtc(retryDate, 780, "Asia/Kolkata");

    const [paidB] = await db
      .insert(marketplaceBookings)
      .values({
        bookingCode: "BYP-H1-RETRY",
        venueId: venue1Id,
        packageId: pkg1Id,
        customerId,
        customerName: "Retry Player",
        customerPhone: "+919876500001",
        businessDate: retryDate,
        startAt: s1,
        endAt: e1,
        durationMinutes: 60,
        status: "APPROVED",
        subtotalPaise: 120000,
        totalPaise: 120000,
        reservationFeeMode: "MANDATORY",
        reservationFeeStatus: "PAID",
        reservationFeePaise: 25000,
        remainingDuePaise: 95000,
        collectionStatus: "DUE",
      })
      .returning();
    await db.insert(resourceAllocations).values({
      bookingId: paidB!.id,
      venueId: venue1Id,
      resourceId: res1aId,
      startAt: s1,
      endAt: e1,
      isActive: true,
    });

    // Inject DB-level failure on refund_attempts insert to simulate partial failure
    await db.execute(sql`
      CREATE OR REPLACE FUNCTION p4_fail_refund_insert() RETURNS trigger AS $$
      BEGIN
        IF NEW.order_id = 'BYP-H1-RETRY-FEE' THEN
          RAISE EXCEPTION 'simulated refund_attempts failure';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    `);
    await db.execute(sql`
      CREATE TRIGGER trg_p4_fail_refund_insert
      BEFORE INSERT ON refund_attempts
      FOR EACH ROW EXECUTE FUNCTION p4_fail_refund_insert();
    `);

    mockState.admin = owner1;
    try {
      const failRes = await ownerCancelPost(
        new Request(`https://bookyourplay.test/api/owner/bookings/${paidB!.id}/cancel`, {
          method: "POST",
          headers: SAME_ORIGIN,
          body: JSON.stringify({ reason: "Temporary outage test" }),
        }),
        { params: Promise.resolve({ id: paidB!.id }) }
      );
      expect(failRes.status).toBe(500);

      // Entire transaction must have rolled back
      const [afterFail] = await db
        .select()
        .from(marketplaceBookings)
        .where(eq(marketplaceBookings.id, paidB!.id));
      expect(afterFail!.status).toBe("APPROVED");
      expect(afterFail!.reservationFeeStatus).toBe("PAID");
      const allocsAfterFail = await db
        .select()
        .from(resourceAllocations)
        .where(eq(resourceAllocations.bookingId, paidB!.id));
      expect(allocsAfterFail.every((a) => a.isActive)).toBe(true);
      const ledgerAfterFail = await db
        .select()
        .from(financialLedger)
        .where(eq(financialLedger.bookingId, paidB!.id));
      expect(ledgerAfterFail).toHaveLength(0);
      const auditAfterFail = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.entityType, "BOOKING"),
            eq(auditLogs.entityId, paidB!.id)
          )
        );
      expect(auditAfterFail).toHaveLength(0);
    } finally {
      await db.execute(sql`DROP TRIGGER IF EXISTS trg_p4_fail_refund_insert ON refund_attempts;`);
      await db.execute(sql`DROP FUNCTION IF EXISTS p4_fail_refund_insert();`);
    }

    // Retry succeeds cleanly and produces exactly 1 ledger row, 1 PENDING refund_attempts, 1 audit log
    const retryOk = await ownerCancelPost(
      new Request(`https://bookyourplay.test/api/owner/bookings/${paidB!.id}/cancel`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ reason: "Temporary outage test" }),
      }),
      { params: Promise.resolve({ id: paidB!.id }) }
    );
    expect(retryOk.status).toBe(200);
    const retryData = await retryOk.json();
    expect(retryData.booking.status).toBe("CANCELLED_BY_VENUE");
    expect(retryData.booking.reservationFeeStatus).toBe("REFUND_PENDING");
    expect(retryData.refundPaise).toBe(25000);
    expect(retryData.refundId).toBe(
      buildDeterministicRefundId(paidB!.id, "venue_cancel")
    );
    expect(retryData.refundId).toMatch(/_venuecancel$/);

    const [raRow] = await db
      .select()
      .from(refundAttempts)
      .where(eq(refundAttempts.bookingId, paidB!.id));
    expect(raRow!.status).toBe("PENDING");
    expect(
      await db
        .select()
        .from(financialLedger)
        .where(eq(financialLedger.bookingId, paidB!.id))
    ).toHaveLength(1);

    // Duplicate retry returns 409 with zero duplicates created
    const dupRetry = await ownerCancelPost(
      new Request(`https://bookyourplay.test/api/owner/bookings/${paidB!.id}/cancel`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ reason: "Duplicate attempt" }),
      }),
      { params: Promise.resolve({ id: paidB!.id }) }
    );
    expect(dupRetry.status).toBe(409);
    expect(
      await db
        .select()
        .from(refundAttempts)
        .where(eq(refundAttempts.bookingId, paidB!.id))
    ).toHaveLength(1);

    // Non-refundable booking (NONE / fee 0) cancels without ledger or refund_attempts rows
    const [freeB] = await db
      .insert(marketplaceBookings)
      .values({
        bookingCode: "BYP-H1-FREE",
        venueId: venue1Id,
        packageId: pkg1Id,
        customerId,
        customerName: "Free Player",
        customerPhone: "+919876500002",
        businessDate: retryDate,
        startAt: s2,
        endAt: e2,
        durationMinutes: 60,
        status: "APPROVED",
        subtotalPaise: 120000,
        totalPaise: 120000,
        reservationFeeMode: "NONE",
        reservationFeeStatus: "NOT_REQUIRED",
        reservationFeePaise: 0,
        remainingDuePaise: 120000,
        collectionStatus: "DUE",
      })
      .returning();

    const freeCancel = await ownerCancelPost(
      new Request(`https://bookyourplay.test/api/owner/bookings/${freeB!.id}/cancel`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ reason: "Rain closure" }),
      }),
      { params: Promise.resolve({ id: freeB!.id }) }
    );
    expect(freeCancel.status).toBe(200);
    const freeData = await freeCancel.json();
    expect(freeData.refundPaise).toBe(0);
    expect(freeData.refundId).toBeNull();
    expect(
      await db
        .select()
        .from(refundAttempts)
        .where(eq(refundAttempts.bookingId, freeB!.id))
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(financialLedger)
        .where(eq(financialLedger.bookingId, freeB!.id))
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.entityType, "BOOKING"),
            eq(auditLogs.entityId, freeB!.id),
            eq(auditLogs.action, "BOOKING_CANCELLED_BY_VENUE")
          )
        )
    ).toHaveLength(1);

    // Pre-existing refund attempt with buildDeterministicRefundId(..., "venue_cancel") cannot be bypassed
    const s3 = venueLocalMinuteToUtc(retryDate, 840, "Asia/Kolkata");
    const e3 = venueLocalMinuteToUtc(retryDate, 900, "Asia/Kolkata");
    const [preRefundB] = await db
      .insert(marketplaceBookings)
      .values({
        bookingCode: "BYP-H1-PREREF",
        venueId: venue1Id,
        packageId: pkg1Id,
        customerId,
        customerName: "Pre-Refund Player",
        customerPhone: "+919876500003",
        businessDate: retryDate,
        startAt: s3,
        endAt: e3,
        durationMinutes: 60,
        status: "APPROVED",
        subtotalPaise: 120000,
        totalPaise: 120000,
        reservationFeeMode: "MANDATORY",
        reservationFeeStatus: "PAID",
        reservationFeePaise: 20000,
        remainingDuePaise: 100000,
        collectionStatus: "DUE",
      })
      .returning();
    const expectedRefundId = buildDeterministicRefundId(
      preRefundB!.id,
      "venue_cancel"
    );
    await db.insert(refundAttempts).values({
      refundId: expectedRefundId,
      bookingId: preRefundB!.id,
      orderId: "BYP-H1-PREREF-FEE",
      amountPaise: 20000,
      currency: "INR",
      reason: "Pre-queued via Cashfree helper",
      status: "PENDING",
      attempts: 0,
    });

    const preCancelRes = await ownerCancelPost(
      new Request(
        `https://bookyourplay.test/api/owner/bookings/${preRefundB!.id}/cancel`,
        {
          method: "POST",
          headers: SAME_ORIGIN,
          body: JSON.stringify({ reason: "Should reuse existing refundId" }),
        }
      ),
      { params: Promise.resolve({ id: preRefundB!.id }) }
    );
    expect(preCancelRes.status).toBe(200);
    const preCancelData = await preCancelRes.json();
    expect(preCancelData.refundId).toBe(expectedRefundId);

    const preRefundRows = await db
      .select()
      .from(refundAttempts)
      .where(eq(refundAttempts.bookingId, preRefundB!.id));
    expect(preRefundRows).toHaveLength(1);
    expect(preRefundRows[0]!.refundId).toBe(expectedRefundId);
  });

  it("M-1: hides dashboard revenue KPIs from STAFF without finance.view and allows with explicit finance.view", async () => {
    const { db } = await getDbRuntime();

    // STAFF with bookings.view only -> operational bookings visible, revenue & commissionBalance are null
    mockState.admin = staff;
    const noFinRes = await dashboardGet(
      new Request(`https://bookyourplay.test/api/owner/dashboard?venueId=${venue1Id}`, {
        headers: SAME_ORIGIN,
      })
    );
    expect(noFinRes.status).toBe(200);
    const noFinData = await noFinRes.json();
    expect(noFinData.bookings.totalCount).toBeGreaterThan(0);
    expect(noFinData.revenue).toBeNull();
    expect(noFinData.commissionBalance).toBeNull();

    // Grant explicit finance.view temporarily -> revenue returned, commissionBalance stays null
    await db
      .update(roleAssignments)
      .set({ permissions: ["bookings.view", "finance.view"] })
      .where(
        and(
          eq(roleAssignments.adminUserId, staff.id),
          eq(roleAssignments.venueId, venue1Id)
        )
      );
    try {
      const withFinRes = await dashboardGet(
        new Request(`https://bookyourplay.test/api/owner/dashboard?venueId=${venue1Id}`, {
          headers: SAME_ORIGIN,
        })
      );
      expect(withFinRes.status).toBe(200);
      const withFinData = await withFinRes.json();
      expect(withFinData.revenue).not.toBeNull();
      expect(withFinData.revenue.grossBookingValuePaise).toBeGreaterThan(0);
      expect(withFinData.commissionBalance).toBeNull();
    } finally {
      await db
        .update(roleAssignments)
        .set({ permissions: ["bookings.view"] })
        .where(
          and(
            eq(roleAssignments.adminUserId, staff.id),
            eq(roleAssignments.venueId, venue1Id)
          )
        );
    }
  });

  it("M-3: serializes dayOfWeek=null schedule upserts and checks slotStepMinutes under parent venue lock", async () => {
    const { db } = await getDbRuntime();
    mockState.admin = owner1;

    await Promise.all([
      schedulePut(
        new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/schedules`, {
          method: "PUT",
          headers: SAME_ORIGIN,
          body: JSON.stringify({
            dayOfWeek: null,
            openMinuteOfDay: 300,
            totalOperatingMinutes: 1080,
            isClosed: false,
          }),
        }),
        { params: Promise.resolve({ id: venue1Id }) }
      ),
      schedulePut(
        new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/schedules`, {
          method: "PUT",
          headers: SAME_ORIGIN,
          body: JSON.stringify({
            dayOfWeek: null,
            openMinuteOfDay: 360,
            totalOperatingMinutes: 1020,
            isClosed: false,
          }),
        }),
        { params: Promise.resolve({ id: venue1Id }) }
      ),
    ]);

    const defaultRows = await db
      .select()
      .from(venueSchedules)
      .where(
        and(eq(venueSchedules.venueId, venue1Id), isNull(venueSchedules.dayOfWeek))
      );
    expect(defaultRows).toHaveLength(1);

    // Changing slotStepMinutes to 90 against open 1020-min schedule (or incompatible) is validated inside tx
    await schedulePut(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/schedules`, {
        method: "PUT",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          dayOfWeek: null,
          openMinuteOfDay: 360,
          totalOperatingMinutes: 1020,
          isClosed: false,
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    const mismatchRes = await venuePatch(
      new Request(`https://bookyourplay.test/api/admin/venues/${venue1Id}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          slotStepMinutes: 90,
          minBookingMinutes: 90,
          maxBookingMinutes: 360,
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(mismatchRes.status).toBe(400);
    expect((await mismatchRes.json()).code).toBe("SCHEDULE_SLOT_STEP_MISMATCH");

    // Restore standard 1200-min default schedule
    await schedulePut(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/schedules`, {
        method: "PUT",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          dayOfWeek: null,
          openMinuteOfDay: 300,
          totalOperatingMinutes: 1200,
          isClosed: false,
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
  });

  it("M-4: hides non-whole-venue packages with inactive resources from discovery while preserving whole-venue & links", async () => {
    const { db } = await getDbRuntime();
    mockState.admin = owner1;

    const wholePkg = await createVenuePackage(
      db,
      { id: sa.id, role: "SUPER_ADMIN" },
      {
        venueId: venue1Id,
        code: "WHOLE1",
        name: "Full Alpha Venue",
        isWholeVenue: true,
        resourceIds: [],
      }
    );

    // Deactivate res1b (referenced by pkg1Id along with res1aId)
    const deact = await resourcePatch(
      new Request(
        `https://bookyourplay.test/api/owner/venues/${venue1Id}/resources/${res1bId}`,
        {
          method: "PATCH",
          headers: SAME_ORIGIN,
          body: JSON.stringify({ isActive: false }),
        }
      ),
      { params: Promise.resolve({ id: venue1Id, resourceId: res1bId }) }
    );
    expect(deact.status).toBe(200);

    try {
      const detail = await getPublicVenueDetail(db, "p4b2-v1");
      expect(detail.packages.map((p) => p.id)).toContain(wholePkg.id);
      expect(detail.packages.map((p) => p.id)).not.toContain(pkg1Id);

      const avail = await getVenueAvailability(db, "p4b2-v1", futureDate);
      expect(avail.packages.map((p) => p.id)).toContain(wholePkg.id);
      expect(avail.packages.map((p) => p.id)).not.toContain(pkg1Id);

      // Summary helper succeeds using bookable whole-venue fallback
      const summaries = await getVenueAvailabilitySummaries(db, [
        { id: venue1Id, slug: "p4b2-v1", timezone: "Asia/Kolkata", slotStepMinutes: 60 },
      ]);
      expect(summaries[venue1Id]).toBeTruthy();

      // package_resources links are preserved (never silently deleted)
      const links = await db
        .select()
        .from(packageResources)
        .where(eq(packageResources.packageId, pkg1Id));
      expect(links).toHaveLength(2);
    } finally {
      await resourcePatch(
        new Request(
          `https://bookyourplay.test/api/owner/venues/${venue1Id}/resources/${res1bId}`,
          {
            method: "PATCH",
            headers: SAME_ORIGIN,
            body: JSON.stringify({ isActive: true }),
          }
        ),
        { params: Promise.resolve({ id: venue1Id, resourceId: res1bId }) }
      );
    }

    // Re-activating resource restores non-whole-venue package in discovery
    const restoredDetail = await getPublicVenueDetail(db, "p4b2-v1");
    expect(restoredDetail.packages.map((p) => p.id)).toContain(pkg1Id);
  });

  it("Phase 4 E2E remediation: enforces explicit finance.view for MANAGER on venue-scoped, multi-venue, and zero-venue dashboard requests", async () => {
    const { db } = await getDbRuntime();

    // 1. MANAGER with ["bookings.view", "schedules.manage"] -> revenue hidden on both scoped & unscoped requests; non-financial KPIs preserved
    mockState.admin = mgrSchedules;
    for (const url of [
      `https://bookyourplay.test/api/owner/dashboard?venueId=${venue1Id}`,
      "https://bookyourplay.test/api/owner/dashboard",
    ]) {
      const res = await dashboardGet(new Request(url, { headers: SAME_ORIGIN }));
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.bookings.totalCount).toBeGreaterThan(0);
      expect(data.venues.length).toBeGreaterThan(0);
      expect(typeof data.disputes.openCount).toBe("number");
      expect(data.revenue).toBeNull();
      expect(data.commissionBalance).toBeNull();
    }

    // Cross-venue request stays blocked (403)
    const crossMgr = await dashboardGet(
      new Request(`https://bookyourplay.test/api/owner/dashboard?venueId=${venue2Id}`, {
        headers: SAME_ORIGIN,
      })
    );
    expect(crossMgr.status).toBe(403);

    // 2. Inactive finance.view assignment on venue1 must NOT unlock revenue
    const [inactiveGrant] = await db
      .insert(roleAssignments)
      .values({
        adminUserId: mgrSchedules.id,
        ownerId: owner1Id,
        venueId: venue1Id,
        role: "MANAGER",
        permissions: ["bookings.view", "finance.view"],
        isActive: false,
        assignedByAdminId: sa.id,
      })
      .returning();

    let extraV2AssignmentId: string | null = null;
    try {
      const inactiveRes = await dashboardGet(
        new Request(`https://bookyourplay.test/api/owner/dashboard?venueId=${venue1Id}`, {
          headers: SAME_ORIGIN,
        })
      );
      expect(inactiveRes.status).toBe(200);
      expect((await inactiveRes.json()).revenue).toBeNull();

      // 3. Grant active finance.view on venue1 only -> revenue visible on both scoped & single-venue unscoped requests
      await db
        .update(roleAssignments)
        .set({ permissions: ["bookings.view", "schedules.manage", "finance.view"] })
        .where(
          and(
            eq(roleAssignments.adminUserId, mgrSchedules.id),
            eq(roleAssignments.venueId, venue1Id),
            eq(roleAssignments.isActive, true)
          )
        );

      for (const url of [
        `https://bookyourplay.test/api/owner/dashboard?venueId=${venue1Id}`,
        "https://bookyourplay.test/api/owner/dashboard",
      ]) {
        const finRes = await dashboardGet(new Request(url, { headers: SAME_ORIGIN }));
        expect(finRes.status).toBe(200);
        const finData = await finRes.json();
        expect(finData.bookings.totalCount).toBeGreaterThan(0);
        expect(finData.revenue).not.toBeNull();
        expect(finData.revenue.grossBookingValuePaise).toBeGreaterThan(0);
        expect(finData.commissionBalance).toBeNull();
      }

      // 4. Add venue2 WITHOUT finance.view -> mixed multi-venue aggregate MUST fail closed (revenue: null)
      const [v2Assign] = await db
        .insert(roleAssignments)
        .values({
          adminUserId: mgrSchedules.id,
          ownerId: owner2Id,
          venueId: venue2Id,
          role: "MANAGER",
          permissions: ["bookings.view", "schedules.manage"],
          isActive: true,
          assignedByAdminId: sa.id,
        })
        .returning();
      extraV2AssignmentId = v2Assign!.id;

      const v1OnlyRes = await dashboardGet(
        new Request(`https://bookyourplay.test/api/owner/dashboard?venueId=${venue1Id}`, {
          headers: SAME_ORIGIN,
        })
      );
      expect(v1OnlyRes.status).toBe(200);
      expect((await v1OnlyRes.json()).revenue).not.toBeNull();

      const v2OnlyRes = await dashboardGet(
        new Request(`https://bookyourplay.test/api/owner/dashboard?venueId=${venue2Id}`, {
          headers: SAME_ORIGIN,
        })
      );
      expect(v2OnlyRes.status).toBe(200);
      const v2Data = await v2OnlyRes.json();
      expect(v2Data.revenue).toBeNull();
      expect(v2Data.commissionBalance).toBeNull();

      const mixedAggRes = await dashboardGet(
        new Request("https://bookyourplay.test/api/owner/dashboard", {
          headers: SAME_ORIGIN,
        })
      );
      expect(mixedAggRes.status).toBe(200);
      const mixedAggData = await mixedAggRes.json();
      expect(mixedAggData.scopeVenueIds).toContain(venue1Id);
      expect(mixedAggData.scopeVenueIds).toContain(venue2Id);
      expect(mixedAggData.revenue).toBeNull();
      expect(mixedAggData.commissionBalance).toBeNull();

      // 5. Grant finance.view on venue2 as well -> aggregate revenue is now permitted
      await db
        .update(roleAssignments)
        .set({ permissions: ["bookings.view", "finance.view"] })
        .where(eq(roleAssignments.id, extraV2AssignmentId));

      const fullAggRes = await dashboardGet(
        new Request("https://bookyourplay.test/api/owner/dashboard", {
          headers: SAME_ORIGIN,
        })
      );
      expect(fullAggRes.status).toBe(200);
      const fullAggData = await fullAggRes.json();
      expect(fullAggData.revenue).not.toBeNull();
      expect(fullAggData.commissionBalance).toBeNull();
    } finally {
      if (extraV2AssignmentId) {
        await db
          .delete(roleAssignments)
          .where(eq(roleAssignments.id, extraV2AssignmentId));
      }
      if (inactiveGrant) {
        await db.delete(roleAssignments).where(eq(roleAssignments.id, inactiveGrant.id));
      }
      await db
        .update(roleAssignments)
        .set({ permissions: ["bookings.view", "schedules.manage"] })
        .where(
          and(
            eq(roleAssignments.adminUserId, mgrSchedules.id),
            eq(roleAssignments.venueId, venue1Id),
            eq(roleAssignments.isActive, true)
          )
        );
    }

    // 6. MANAGER with zero active venue assignments receives revenue: null
    const [unassignedMgr] = await db
      .insert(adminUsers)
      .values({
        email: "p4b2.mgr.none@byp.test",
        name: "Unassigned Mgr",
        role: "MANAGER",
        passwordHash: "scrypt:test:hash",
      })
      .returning();
    try {
      mockState.admin = {
        id: unassignedMgr!.id,
        email: unassignedMgr!.email,
        name: unassignedMgr!.name,
        role: "MANAGER",
        sessionId: "p4b2-mgr-none",
      };
      const zeroRes = await dashboardGet(
        new Request("https://bookyourplay.test/api/owner/dashboard", {
          headers: SAME_ORIGIN,
        })
      );
      expect(zeroRes.status).toBe(200);
      const zeroData = await zeroRes.json();
      expect(zeroData.venues).toEqual([]);
      expect(zeroData.revenue).toBeNull();
      expect(zeroData.commissionBalance).toBeNull();
    } finally {
      await db.delete(adminUsers).where(eq(adminUsers.id, unassignedMgr!.id));
    }

    // 7. Direct OWNER and SUPER_ADMIN behavior remains unchanged
    mockState.admin = owner1;
    const ownerRes = await dashboardGet(
      new Request(`https://bookyourplay.test/api/owner/dashboard?venueId=${venue1Id}`, {
        headers: SAME_ORIGIN,
      })
    );
    expect(ownerRes.status).toBe(200);
    const ownerData = await ownerRes.json();
    expect(ownerData.revenue).not.toBeNull();
    expect(ownerData.commissionBalance).not.toBeNull();

    mockState.admin = sa;
    const saRes = await dashboardGet(
      new Request(`https://bookyourplay.test/api/owner/dashboard?venueId=${venue1Id}`, {
        headers: SAME_ORIGIN,
      })
    );
    expect(saRes.status).toBe(200);
    const saData = await saRes.json();
    expect(saData.revenue).not.toBeNull();
    expect(saData.commissionBalance).not.toBeNull();
  });
});
