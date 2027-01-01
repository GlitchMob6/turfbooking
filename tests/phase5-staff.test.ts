import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { and, eq } from "drizzle-orm";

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
  marketplaceBookings,
  roleAssignments,
  users,
} from "@/db/schema";
import { signBookingQrPayload } from "@/lib/marketplace/qr";
import {
  createOwnerAccount,
  createVenuePackage,
  createVenueResource,
  registerVenue,
  seedMarketplaceDefaults,
} from "@/lib/marketplace/venue-service";
import { GET as staffBookingsGet } from "@/app/api/staff/bookings/route";
import { POST as staffLookupPost } from "@/app/api/staff/bookings/lookup/route";
import { POST as staffCheckInPost } from "@/app/api/staff/bookings/[id]/check-in/route";
import { POST as staffCompletePost } from "@/app/api/staff/bookings/[id]/complete/route";
import { POST as staffNoShowPost } from "@/app/api/staff/bookings/[id]/no-show/route";
import { POST as ownerApprovePost } from "@/app/api/owner/bookings/[id]/approve/route";
import { POST as ownerRejectPost } from "@/app/api/owner/bookings/[id]/reject/route";

const SAME_ORIGIN = {
  "content-type": "application/json",
  origin: "https://bookyourplay.test",
  host: "bookyourplay.test",
};

describe("Phase 5 Batch 1 — Staff API Hardening", () => {
  const sa = {
    id: "",
    email: "p5b1.sa@byp.test",
    name: "SA P5B1",
    role: "SUPER_ADMIN" as const,
    sessionId: "p5b1-sa",
  };
  const owner = {
    id: "",
    email: "p5b1.owner@byp.test",
    name: "Owner P5B1",
    role: "OWNER" as const,
    sessionId: "p5b1-owner",
  };
  const staffFull = {
    id: "",
    email: "p5b1.staff.full@byp.test",
    name: "Staff Full",
    role: "STAFF" as const,
    sessionId: "p5b1-staff-full",
  };
  const staffViewOnly = {
    id: "",
    email: "p5b1.staff.view@byp.test",
    name: "Staff View Only",
    role: "STAFF" as const,
    sessionId: "p5b1-staff-view",
  };
  const staffNoView = {
    id: "",
    email: "p5b1.staff.noview@byp.test",
    name: "Staff No View",
    role: "STAFF" as const,
    sessionId: "p5b1-staff-noview",
  };
  const staffInactive = {
    id: "",
    email: "p5b1.staff.inactive@byp.test",
    name: "Staff Inactive",
    role: "STAFF" as const,
    sessionId: "p5b1-staff-inactive",
  };

  let venue1Id = "";
  let venue2Id = "";
  let pkg1Id = "";
  let pkg2Id = "";
  let customerId = "";
  const bulkDate = "2027-08-10";
  const legacyDate = "2027-08-12";
  const windowDate = "2027-08-11";
  let earlyBookingId = "";
  let earlyBookingCode = "";
  let activeBookingId = "";
  let activeBookingCode = "";
  let expiredBookingId = "";
  let expiredBookingCode = "";
  let checkedInBookingId = "";
  let checkedInBookingCode = "";
  let pendingBookingId = "";
  let venue2BookingCode = "";

  beforeAll(async () => {
    const { db } = await getDbRuntime();
    const { cricketSportId } = await seedMarketplaceDefaults(db);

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
    owner.id = await mkAdmin(owner.email, owner.name, "OWNER");
    staffFull.id = await mkAdmin(staffFull.email, staffFull.name, "STAFF");
    staffViewOnly.id = await mkAdmin(staffViewOnly.email, staffViewOnly.name, "STAFF");
    staffNoView.id = await mkAdmin(staffNoView.email, staffNoView.name, "STAFF");
    staffInactive.id = await mkAdmin(staffInactive.email, staffInactive.name, "STAFF");

    const ownerRecord = await createOwnerAccount(
      db,
      { id: sa.id, role: "SUPER_ADMIN" },
      { adminUserId: owner.id, businessName: "Phase5 Arena" }
    );

    const v1 = await registerVenue(
      db,
      { id: sa.id, role: "SUPER_ADMIN" },
      {
        ownerId: ownerRecord.id,
        slug: "p5b1-v1",
        name: "Phase5 Turf One",
        city: "Nashik",
        timezone: "Asia/Kolkata",
        status: "ACTIVE",
        lateArrivalGraceMinutes: 20,
      }
    );
    const v2 = await registerVenue(
      db,
      { id: sa.id, role: "SUPER_ADMIN" },
      {
        ownerId: ownerRecord.id,
        slug: "p5b1-v2",
        name: "Phase5 Turf Two",
        city: "Pune",
        timezone: "Asia/Kolkata",
        status: "ACTIVE",
        lateArrivalGraceMinutes: 15,
      }
    );
    venue1Id = v1.id;
    venue2Id = v2.id;

    const r1 = await createVenueResource(
      db,
      { id: sa.id, role: "SUPER_ADMIN" },
      { venueId: venue1Id, sportId: cricketSportId, code: "P1", name: "Pitch 1" }
    );
    const r2 = await createVenueResource(
      db,
      { id: sa.id, role: "SUPER_ADMIN" },
      { venueId: venue2Id, sportId: cricketSportId, code: "P2", name: "Pitch 2" }
    );

    pkg1Id = (
      await createVenuePackage(
        db,
        { id: sa.id, role: "SUPER_ADMIN" },
        {
          venueId: venue1Id,
          code: "P5PKG1",
          name: "Alpha Pitch Pack",
          resourceIds: [r1.id],
        }
      )
    ).id;
    pkg2Id = (
      await createVenuePackage(
        db,
        { id: sa.id, role: "SUPER_ADMIN" },
        {
          venueId: venue2Id,
          code: "P5PKG2",
          name: "Beta Pitch Pack",
          resourceIds: [r2.id],
        }
      )
    ).id;

    await db.insert(roleAssignments).values([
      {
        adminUserId: staffFull.id,
        ownerId: ownerRecord.id,
        venueId: venue1Id,
        role: "STAFF",
        permissions: [
          "bookings.view",
          "checkin.qr",
          "collections.record",
          "noshow.mark",
        ],
        isActive: true,
        assignedByAdminId: sa.id,
      },
      {
        adminUserId: staffViewOnly.id,
        ownerId: ownerRecord.id,
        venueId: venue1Id,
        role: "STAFF",
        permissions: ["bookings.view"],
        isActive: true,
        assignedByAdminId: sa.id,
      },
      {
        adminUserId: staffNoView.id,
        ownerId: ownerRecord.id,
        venueId: venue1Id,
        role: "STAFF",
        permissions: ["checkin.qr"],
        isActive: true,
        assignedByAdminId: sa.id,
      },
      {
        adminUserId: staffInactive.id,
        ownerId: ownerRecord.id,
        venueId: venue1Id,
        role: "STAFF",
        permissions: [
          "bookings.view",
          "bookings.approve",
          "checkin.qr",
          "collections.record",
          "noshow.mark",
        ],
        isActive: false,
        assignedByAdminId: sa.id,
      },
    ]);

    const [cust] = await db
      .insert(users)
      .values({
        phoneE164: "+919800011122",
        email: "hidden.customer@byp.test",
        username: "P5 Customer",
      })
      .returning();
    customerId = cust!.id;

    // Seed 105 bookings on bulkDate (venue1) to test default limit=50, max limit=100, offset & tie-break sorting
    const sharedStart = new Date(`${bulkDate}T08:00:00.000Z`);
    const sharedEnd = new Date(`${bulkDate}T09:00:00.000Z`);
    const bulkValues = Array.from({ length: 105 }, (_, i) => {
      const idx = String(i + 1).padStart(3, "0");
      return {
        bookingCode: `BYP-P5-${idx}`,
        venueId: venue1Id,
        packageId: pkg1Id,
        customerId,
        customerName:
          i === 0
            ? "Rahul_Special%"
            : i === 1
              ? "Amit Sharma"
              : i === 2
                ? "Back\\Slash User"
                : `Player ${idx}`,
        customerPhone: i === 1 ? "+919988776655" : "+919800011122",
        businessDate: bulkDate,
        startAt: i < 3 ? sharedStart : new Date(sharedStart.getTime() + i * 60_000),
        endAt: i < 3 ? sharedEnd : new Date(sharedEnd.getTime() + i * 60_000),
        durationMinutes: 60,
        status:
          i % 3 === 0
            ? ("APPROVED" as const)
            : i % 3 === 1
              ? ("PENDING_APPROVAL" as const)
              : ("COMPLETED" as const),
        subtotalPaise: 100000,
        totalPaise: 100000,
        reservationFeeMode: "MANDATORY" as const,
        reservationFeeStatus: "PAID" as const,
        reservationFeePaise: 20000,
        remainingDuePaise: 80000,
        collectionStatus: "DUE" as const,
      };
    });
    await db.insert(marketplaceBookings).values(bulkValues);

    // Seed 205 bookings on legacyDate (venue1) to verify legacy unpaginated cap at 200
    const legacyStart = new Date(`${legacyDate}T04:00:00.000Z`);
    const legacyValues = Array.from({ length: 205 }, (_, i) => {
      const idx = String(i + 1).padStart(3, "0");
      return {
        bookingCode: `BYP-LEG-${idx}`,
        venueId: venue1Id,
        packageId: pkg1Id,
        customerId,
        customerName: `Legacy Player ${idx}`,
        customerPhone: "+919800011122",
        businessDate: legacyDate,
        startAt: new Date(legacyStart.getTime() + i * 60_000),
        endAt: new Date(legacyStart.getTime() + (i + 60) * 60_000),
        durationMinutes: 60,
        status: "APPROVED" as const,
        subtotalPaise: 100000,
        totalPaise: 100000,
        reservationFeeMode: "NONE" as const,
        reservationFeeStatus: "NOT_REQUIRED" as const,
        reservationFeePaise: 0,
        remainingDuePaise: 100000,
        collectionStatus: "DUE" as const,
      };
    });
    await db.insert(marketplaceBookings).values(legacyValues);

    // Seed window-testing bookings relative to Date.now()
    const nowMs = Date.now();
    const [earlyB] = await db
      .insert(marketplaceBookings)
      .values({
        bookingCode: "BYP-WIN-EARLY",
        venueId: venue1Id,
        packageId: pkg1Id,
        customerId,
        customerName: "Early Player",
        customerPhone: "+919800011122",
        businessDate: windowDate,
        startAt: new Date(nowMs + 4 * 60 * 60_000),
        endAt: new Date(nowMs + 5 * 60 * 60_000),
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
    earlyBookingId = earlyB!.id;
    earlyBookingCode = earlyB!.bookingCode;

    const [activeB] = await db
      .insert(marketplaceBookings)
      .values({
        bookingCode: "BYP-WIN-NOW",
        venueId: venue1Id,
        packageId: pkg1Id,
        customerId,
        customerName: "Active Player",
        customerPhone: "+919800011122",
        businessDate: windowDate,
        startAt: new Date(nowMs - 10 * 60_000),
        endAt: new Date(nowMs + 50 * 60_000),
        durationMinutes: 60,
        status: "ATTENDANCE_CONFIRMED",
        subtotalPaise: 120000,
        totalPaise: 120000,
        reservationFeeMode: "NONE",
        reservationFeeStatus: "NOT_REQUIRED",
        reservationFeePaise: 0,
        remainingDuePaise: 120000,
        collectionStatus: "DUE",
      })
      .returning();
    activeBookingId = activeB!.id;
    activeBookingCode = activeB!.bookingCode;

    const [expiredB] = await db
      .insert(marketplaceBookings)
      .values({
        bookingCode: "BYP-WIN-EXP",
        venueId: venue1Id,
        packageId: pkg1Id,
        customerId,
        customerName: "Expired Player",
        customerPhone: "+919800011122",
        businessDate: windowDate,
        startAt: new Date(nowMs - 4 * 60 * 60_000),
        endAt: new Date(nowMs - 3 * 60 * 60_000),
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
    expiredBookingId = expiredB!.id;
    expiredBookingCode = expiredB!.bookingCode;

    const [checkedInB] = await db
      .insert(marketplaceBookings)
      .values({
        bookingCode: "BYP-WIN-CHK",
        venueId: venue1Id,
        packageId: pkg1Id,
        customerId,
        customerName: "Checked Player",
        customerPhone: "+919800011122",
        businessDate: windowDate,
        startAt: new Date(nowMs - 15 * 60_000),
        endAt: new Date(nowMs + 45 * 60_000),
        durationMinutes: 60,
        status: "CHECKED_IN",
        checkedInAt: new Date(nowMs - 10 * 60_000),
        subtotalPaise: 120000,
        totalPaise: 120000,
        reservationFeeMode: "NONE",
        reservationFeeStatus: "NOT_REQUIRED",
        reservationFeePaise: 0,
        remainingDuePaise: 120000,
        collectionStatus: "DUE",
      })
      .returning();
    checkedInBookingId = checkedInB!.id;
    checkedInBookingCode = checkedInB!.bookingCode;

    const [pendingB] = await db
      .insert(marketplaceBookings)
      .values({
        bookingCode: "BYP-P5-PEND",
        venueId: venue1Id,
        packageId: pkg1Id,
        customerId,
        customerName: "Pending Player",
        customerPhone: "+919800011122",
        businessDate: windowDate,
        startAt: new Date(nowMs + 6 * 60 * 60_000),
        endAt: new Date(nowMs + 7 * 60 * 60_000),
        durationMinutes: 60,
        status: "PENDING_APPROVAL",
        subtotalPaise: 120000,
        totalPaise: 120000,
        reservationFeeMode: "NONE",
        reservationFeeStatus: "NOT_REQUIRED",
        reservationFeePaise: 0,
        remainingDuePaise: 120000,
        collectionStatus: "NOT_DUE",
      })
      .returning();
    pendingBookingId = pendingB!.id;

    const [v2b] = await db
      .insert(marketplaceBookings)
      .values({
        bookingCode: "BYP-V2-ISO",
        venueId: venue2Id,
        packageId: pkg2Id,
        customerId,
        customerName: "Beta Player",
        customerPhone: "+919800011122",
        businessDate: windowDate,
        startAt: new Date(nowMs - 5 * 60_000),
        endAt: new Date(nowMs + 55 * 60_000),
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
    venue2BookingCode = v2b!.bookingCode;
  });

  afterAll(async () => {
    mockState.admin = null;
    await resetDbRuntimeForTests();
  });

  it("supports Option A legacy unpaginated Flutter mode (cap 200), strict paginated mode (default 50 / max 100), non-overlapping pages & packageName enrichment", async () => {
    mockState.admin = staffFull;

    // Missing venueId rejected
    const missingVenueRes = await staffBookingsGet(
      new Request("https://bookyourplay.test/api/staff/bookings", {
        headers: SAME_ORIGIN,
      })
    );
    expect(missingVenueRes.status).toBe(400);

    // Legacy unpaginated request (no limit/offset) on 105 bookings returns ALL 105 (Flutter compatibility!)
    const legacy105Res = await staffBookingsGet(
      new Request(
        `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&date=${bulkDate}`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(legacy105Res.status).toBe(200);
    const legacy105Data = await legacy105Res.json();
    expect(legacy105Data.items).toHaveLength(105);
    expect(legacy105Data.total).toBe(105);
    expect(legacy105Data.limit).toBe(200);
    expect(legacy105Data.offset).toBe(0);
    expect(legacy105Data.hasMore).toBe(false);

    // Legacy unpaginated request on 205 bookings caps at 200 with hasMore=true
    const legacy205Res = await staffBookingsGet(
      new Request(
        `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&date=${legacyDate}`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(legacy205Res.status).toBe(200);
    const legacy205Data = await legacy205Res.json();
    expect(legacy205Data.items).toHaveLength(200);
    expect(legacy205Data.total).toBe(205);
    expect(legacy205Data.limit).toBe(200);
    expect(legacy205Data.offset).toBe(0);
    expect(legacy205Data.hasMore).toBe(true);

    // Explicit offset=0 (no limit) MUST trigger paginated mode (default limit=50, NOT legacy 200!)
    const offsetZeroRes = await staffBookingsGet(
      new Request(
        `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&date=${bulkDate}&offset=0`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(offsetZeroRes.status).toBe(200);
    const offsetZeroData = await offsetZeroRes.json();
    expect(offsetZeroData.items).toHaveLength(50);
    expect(offsetZeroData.total).toBe(105);
    expect(offsetZeroData.limit).toBe(50);
    expect(offsetZeroData.offset).toBe(0);
    expect(offsetZeroData.hasMore).toBe(true);

    // Explicit limit=50 triggers paginated mode
    const defRes = await staffBookingsGet(
      new Request(
        `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&date=${bulkDate}&limit=50`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(defRes.status).toBe(200);
    const defData = await defRes.json();
    expect(defData.items).toHaveLength(50);
    expect(defData.total).toBe(105);
    expect(defData.limit).toBe(50);
    expect(defData.offset).toBe(0);
    expect(defData.hasMore).toBe(true);

    // Flutter-compatible fields + additive packageName + no extra PII email leakage
    const first = defData.items[0] as Record<string, unknown>;
    expect(first).toHaveProperty("id");
    expect(first).toHaveProperty("bookingCode");
    expect(first).toHaveProperty("venueId", venue1Id);
    expect(first).toHaveProperty("packageId", pkg1Id);
    expect(first).toHaveProperty("packageName", "Alpha Pitch Pack");
    expect(first).toHaveProperty("customerName");
    expect(first).toHaveProperty("customerPhone");
    expect(first).toHaveProperty("businessDate", bulkDate);
    expect(first).toHaveProperty("status");
    expect(first).toHaveProperty("totalPaise");
    expect(first).not.toHaveProperty("customerEmail");
    expect(first).not.toHaveProperty("email");

    // Deterministic tie-break ordering on repeated calls (first 3 share identical startAt)
    const defRes2 = await staffBookingsGet(
      new Request(
        `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&date=${bulkDate}&limit=50`,
        { headers: SAME_ORIGIN }
      )
    );
    const defData2 = await defRes2.json();
    expect(defData.items.slice(0, 5).map((r: { id: string }) => r.id)).toEqual(
      defData2.items.slice(0, 5).map((r: { id: string }) => r.id)
    );
    const tiedIds = defData.items.slice(0, 3).map((r: { id: string }) => r.id);
    expect(tiedIds).toEqual([...tiedIds].sort());

    // Explicit limit=100 succeeds
    const maxRes = await staffBookingsGet(
      new Request(
        `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&date=${bulkDate}&limit=100`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(maxRes.status).toBe(200);
    const maxData = await maxRes.json();
    expect(maxData.limit).toBe(100);
    expect(maxData.items).toHaveLength(100);
    expect(maxData.hasMore).toBe(true);

    // Adjacent pages (40 + 40 + 25 = 105) have zero duplicates and zero gaps
    const p1 = await (
      await staffBookingsGet(
        new Request(
          `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&date=${bulkDate}&limit=40&offset=0`,
          { headers: SAME_ORIGIN }
        )
      )
    ).json();
    const p2 = await (
      await staffBookingsGet(
        new Request(
          `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&date=${bulkDate}&limit=40&offset=40`,
          { headers: SAME_ORIGIN }
        )
      )
    ).json();
    const p3 = await (
      await staffBookingsGet(
        new Request(
          `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&date=${bulkDate}&limit=40&offset=80`,
          { headers: SAME_ORIGIN }
        )
      )
    ).json();
    expect(p1.items).toHaveLength(40);
    expect(p2.items).toHaveLength(40);
    expect(p3.items).toHaveLength(25);
    expect(p1.hasMore).toBe(true);
    expect(p2.hasMore).toBe(true);
    expect(p3.hasMore).toBe(false);
    const seenIds = new Set([
      ...p1.items.map((r: { id: string }) => r.id),
      ...p2.items.map((r: { id: string }) => r.id),
      ...p3.items.map((r: { id: string }) => r.id),
    ]);
    expect(seenIds.size).toBe(105);

    // Strict validation rejects malformed, negative, fractional, empty, zero & over-max values with 400 VALIDATION_ERROR
    for (const qs of [
      "limit=abc",
      "limit=-5",
      "limit=50.5",
      "limit=0",
      "limit=101",
      "limit=500",
      "limit=",
      "offset=-1",
      "offset=abc",
      "offset=1.5",
      "offset=100001",
      "offset=",
    ]) {
      const badRes = await staffBookingsGet(
        new Request(
          `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&date=${bulkDate}&${qs}`,
          { headers: SAME_ORIGIN }
        )
      );
      expect(badRes.status).toBe(400);
      expect((await badRes.json()).code).toBe("VALIDATION_ERROR");
    }
  });

  it("validates real calendar dates, status filter, and parameterized search safely", async () => {
    mockState.admin = staffFull;

    // Invalid calendar dates rejected with 400 VALIDATION_ERROR
    for (const badDate of ["2027-02-30", "2027-02-29", "2027-13-01", "2027-04-31", "not-a-date"]) {
      const res = await staffBookingsGet(
        new Request(
          `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&date=${encodeURIComponent(badDate)}`,
          { headers: SAME_ORIGIN }
        )
      );
      expect(res.status).toBe(400);
      const err = await res.json();
      expect(err.code).toBe("VALIDATION_ERROR");
    }

    // Valid leap-year date accepted
    const leapRes = await staffBookingsGet(
      new Request(
        `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&date=2028-02-29`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(leapRes.status).toBe(200);
    expect((await leapRes.json()).items).toEqual([]);

    // Status filter (single + multi)
    const approvedRes = await staffBookingsGet(
      new Request(
        `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&date=${bulkDate}&status=APPROVED`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(approvedRes.status).toBe(200);
    const approvedData = await approvedRes.json();
    expect(approvedData.total).toBe(35);
    expect(
      approvedData.items.every((r: { status: string }) => r.status === "APPROVED")
    ).toBe(true);

    const multiRes = await staffBookingsGet(
      new Request(
        `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&date=${bulkDate}&status=APPROVED,COMPLETED`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(multiRes.status).toBe(200);
    expect((await multiRes.json()).total).toBe(70);

    // Invalid status and empty comma-only status filters rejected
    for (const badStatus of ["NOPE_STATUS", ",,,", " , "]) {
      const badStatusRes = await staffBookingsGet(
        new Request(
          `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&status=${encodeURIComponent(badStatus)}`,
          { headers: SAME_ORIGIN }
        )
      );
      expect(badStatusRes.status).toBe(400);
      expect((await badStatusRes.json()).code).toBe("VALIDATION_ERROR");
    }

    // Search escapes ILIKE wildcards (%, _, and literal backslash \) and finds phone/code/name safely
    const wildRes = await staffBookingsGet(
      new Request(
        `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&date=${bulkDate}&search=${encodeURIComponent("Rahul_Special%")}`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(wildRes.status).toBe(200);
    const wildData = await wildRes.json();
    expect(wildData.total).toBe(1);
    expect(wildData.items[0].bookingCode).toBe("BYP-P5-001");

    const backslashRes = await staffBookingsGet(
      new Request(
        `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&date=${bulkDate}&search=${encodeURIComponent("Back\\Slash")}`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(backslashRes.status).toBe(200);
    const backslashData = await backslashRes.json();
    expect(backslashData.total).toBe(1);
    expect(backslashData.items[0].bookingCode).toBe("BYP-P5-003");

    const bareBackslashRes = await staffBookingsGet(
      new Request(
        `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&date=${bulkDate}&search=${encodeURIComponent("\\")}`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(bareBackslashRes.status).toBe(200);
    expect((await bareBackslashRes.json()).total).toBe(1);

    const phoneRes = await staffBookingsGet(
      new Request(
        `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&date=${bulkDate}&search=${encodeURIComponent("9988776655")}`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(phoneRes.status).toBe(200);
    expect((await phoneRes.json()).items[0].customerName).toBe("Amit Sharma");

    const bareWildRes = await staffBookingsGet(
      new Request(
        `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&date=${bulkDate}&search=${encodeURIComponent("%")}`,
        { headers: SAME_ORIGIN }
      )
    );
    expect(bareWildRes.status).toBe(200);
    expect((await bareWildRes.json()).total).toBe(1);

    // Cross-venue package join isolation: booking on venue1 pointing to venue2's package yields packageName: null
    const { db } = await getDbRuntime();
    const isoDate = "2028-03-10";
    const [crossPkgBooking] = await db
      .insert(marketplaceBookings)
      .values({
        bookingCode: "BYP-CROSS-PKG",
        venueId: venue1Id,
        packageId: pkg2Id,
        customerId,
        customerName: "CrossPkg Test",
        customerPhone: "+919800011122",
        businessDate: isoDate,
        startAt: new Date(`${isoDate}T10:00:00.000Z`),
        endAt: new Date(`${isoDate}T11:00:00.000Z`),
        durationMinutes: 60,
        status: "APPROVED",
        subtotalPaise: 100000,
        totalPaise: 100000,
        reservationFeeMode: "NONE",
        reservationFeeStatus: "NOT_REQUIRED",
        reservationFeePaise: 0,
        remainingDuePaise: 100000,
        collectionStatus: "DUE",
      })
      .returning();
    try {
      const isoRes = await staffBookingsGet(
        new Request(
          `https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}&date=${isoDate}`,
          { headers: SAME_ORIGIN }
        )
      );
      expect(isoRes.status).toBe(200);
      const isoData = await isoRes.json();
      expect(isoData.items).toHaveLength(1);
      expect(isoData.items[0].packageName).toBeNull();
    } finally {
      await db
        .delete(marketplaceBookings)
        .where(eq(marketplaceBookings.id, crossPkgBooking!.id));
    }
  });

  it("enforces cross-venue isolation, granular permissions, and inactive assignments", async () => {
    // Cross-venue bookings list -> 403
    mockState.admin = staffFull;
    const crossList = await staffBookingsGet(
      new Request(`https://bookyourplay.test/api/staff/bookings?venueId=${venue2Id}`, {
        headers: SAME_ORIGIN,
      })
    );
    expect(crossList.status).toBe(403);

    // Cross-venue lookup -> 403
    const crossLookup = await staffLookupPost(
      new Request("https://bookyourplay.test/api/staff/bookings/lookup", {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ bookingCode: venue2BookingCode }),
      })
    );
    expect(crossLookup.status).toBe(403);

    // Missing bookings.view -> 403
    mockState.admin = staffNoView;
    const noViewRes = await staffBookingsGet(
      new Request(`https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}`, {
        headers: SAME_ORIGIN,
      })
    );
    expect(noViewRes.status).toBe(403);

    // Missing checkin.qr -> 403 on lookup and check-in
    mockState.admin = staffViewOnly;
    const noQrLookup = await staffLookupPost(
      new Request("https://bookyourplay.test/api/staff/bookings/lookup", {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ bookingCode: activeBookingCode }),
      })
    );
    expect(noQrLookup.status).toBe(403);

    const noQrCheckIn = await staffCheckInPost(
      new Request(`https://bookyourplay.test/api/staff/bookings/${activeBookingId}/check-in`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: "{}",
      }),
      { params: Promise.resolve({ id: activeBookingId }) }
    );
    expect(noQrCheckIn.status).toBe(403);

    // Missing collections.record -> 403
    const noCol = await staffCompletePost(
      new Request(`https://bookyourplay.test/api/staff/bookings/${checkedInBookingId}/complete`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          actualCollectedPaise: 120000,
          collectionMethod: "UPI",
        }),
      }),
      { params: Promise.resolve({ id: checkedInBookingId }) }
    );
    expect(noCol.status).toBe(403);

    // Missing noshow.mark -> 403
    const noNoShow = await staffNoShowPost(
      new Request(`https://bookyourplay.test/api/staff/bookings/${expiredBookingId}/no-show`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: "{}",
      }),
      { params: Promise.resolve({ id: expiredBookingId }) }
    );
    expect(noNoShow.status).toBe(403);

    // Missing bookings.approve -> 403 on approve & reject (even for staffFull!)
    mockState.admin = staffFull;
    const noApprove = await ownerApprovePost(
      new Request(`https://bookyourplay.test/api/owner/bookings/${pendingBookingId}/approve`, {
        method: "POST",
        headers: SAME_ORIGIN,
      }),
      { params: Promise.resolve({ id: pendingBookingId }) }
    );
    expect(noApprove.status).toBe(403);

    const noReject = await ownerRejectPost(
      new Request(`https://bookyourplay.test/api/owner/bookings/${pendingBookingId}/reject`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ reason: "No permission test" }),
      }),
      { params: Promise.resolve({ id: pendingBookingId }) }
    );
    expect(noReject.status).toBe(403);

    // Inactive/revoked assignment -> 403 on all endpoints even with full permission list
    mockState.admin = staffInactive;
    const inactiveList = await staffBookingsGet(
      new Request(`https://bookyourplay.test/api/staff/bookings?venueId=${venue1Id}`, {
        headers: SAME_ORIGIN,
      })
    );
    expect(inactiveList.status).toBe(403);

    const inactiveLookup = await staffLookupPost(
      new Request("https://bookyourplay.test/api/staff/bookings/lookup", {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ bookingCode: activeBookingCode }),
      })
    );
    expect(inactiveLookup.status).toBe(403);

    const inactiveApprove = await ownerApprovePost(
      new Request(`https://bookyourplay.test/api/owner/bookings/${pendingBookingId}/approve`, {
        method: "POST",
        headers: SAME_ORIGIN,
      }),
      { params: Promise.resolve({ id: pendingBookingId }) }
    );
    expect(inactiveApprove.status).toBe(403);
  });

  it("returns packageName, venueTimezone, and accurate checkInWindow flags from lookup without mutating state", async () => {
    const { db } = await getDbRuntime();
    mockState.admin = staffFull;

    // 1. Valid QR in early window
    const earlyQr = signBookingQrPayload(earlyBookingCode);
    const earlyRes = await staffLookupPost(
      new Request("https://bookyourplay.test/api/staff/bookings/lookup", {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ qrPayload: earlyQr }),
      })
    );
    expect(earlyRes.status).toBe(200);
    const earlyData = await earlyRes.json();
    expect(earlyData.packageName).toBe("Alpha Pitch Pack");
    expect(earlyData.booking.packageName).toBe("Alpha Pitch Pack");
    expect(earlyData.venueTimezone).toBe("Asia/Kolkata");
    expect(earlyData.checkInWindow.earlyWindowMinutes).toBe(30);
    expect(earlyData.checkInWindow.lateArrivalGraceMinutes).toBe(20);
    expect(earlyData.checkInWindow.tooEarly).toBe(true);
    expect(earlyData.checkInWindow.expired).toBe(false);
    expect(earlyData.checkInWindow.alreadyCheckedIn).toBe(false);
    expect(earlyData.checkInWindow.withinWindow).toBe(false);
    expect(earlyData.checkInWindow.canCheckInNow).toBe(false);
    expect(earlyData.actions.canCheckIn).toBe(true);

    // 2. Active window via lowercase manual bookingCode
    const activeRes = await staffLookupPost(
      new Request("https://bookyourplay.test/api/staff/bookings/lookup", {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ bookingCode: `  ${activeBookingCode.toLowerCase()}  ` }),
      })
    );
    expect(activeRes.status).toBe(200);
    const activeData = await activeRes.json();
    expect(activeData.checkInWindow.tooEarly).toBe(false);
    expect(activeData.checkInWindow.expired).toBe(false);
    expect(activeData.checkInWindow.alreadyCheckedIn).toBe(false);
    expect(activeData.checkInWindow.withinWindow).toBe(true);
    expect(activeData.checkInWindow.canCheckInNow).toBe(true);

    // Lookup must NOT mutate booking status
    const [activeRow] = await db
      .select({ status: marketplaceBookings.status, checkedInAt: marketplaceBookings.checkedInAt })
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, activeBookingId));
    expect(activeRow!.status).toBe("ATTENDANCE_CONFIRMED");
    expect(activeRow!.checkedInAt).toBeNull();

    // 3. Expired window
    const expiredRes = await staffLookupPost(
      new Request("https://bookyourplay.test/api/staff/bookings/lookup", {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ bookingCode: expiredBookingCode }),
      })
    );
    expect(expiredRes.status).toBe(200);
    const expiredData = await expiredRes.json();
    expect(expiredData.checkInWindow.tooEarly).toBe(false);
    expect(expiredData.checkInWindow.expired).toBe(true);
    expect(expiredData.checkInWindow.withinWindow).toBe(false);
    expect(expiredData.checkInWindow.canCheckInNow).toBe(false);

    // 4. Already checked-in
    const checkedRes = await staffLookupPost(
      new Request("https://bookyourplay.test/api/staff/bookings/lookup", {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ bookingCode: checkedInBookingCode }),
      })
    );
    expect(checkedRes.status).toBe(200);
    const checkedData = await checkedRes.json();
    expect(checkedData.checkInWindow.alreadyCheckedIn).toBe(true);
    expect(checkedData.checkInWindow.canCheckInNow).toBe(false);
    expect(checkedData.actions.canCheckIn).toBe(false);
    expect(checkedData.actions.canComplete).toBe(true);

    // 5. Tampered QR signature rejected with 400
    const badQrRes = await staffLookupPost(
      new Request("https://bookyourplay.test/api/staff/bookings/lookup", {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          qrPayload: `${earlyQr.slice(0, -2)}AA`,
        }),
      })
    );
    expect(badQrRes.status).toBe(400);

    // Sanity check earliestAt / latestAt match earlyBooking timestamps
    const [earlyRow] = await db
      .select({ startAt: marketplaceBookings.startAt, endAt: marketplaceBookings.endAt })
      .from(marketplaceBookings)
      .where(and(eq(marketplaceBookings.id, earlyBookingId)));
    expect(earlyData.checkInWindow.earliestAt).toBe(
      new Date(earlyRow!.startAt.getTime() - 30 * 60_000).toISOString()
    );
    expect(earlyData.checkInWindow.latestAt).toBe(
      new Date(earlyRow!.endAt.getTime() + 20 * 60_000).toISOString()
    );

    // 6. Invalid QR format (non-BYT1 / URL payload) rejected with 400
    for (const invalidFormat of ["NOT-A-QR", "https://evil.example/pay"]) {
      const fmtRes = await staffLookupPost(
        new Request("https://bookyourplay.test/api/staff/bookings/lookup", {
          method: "POST",
          headers: SAME_ORIGIN,
          body: JSON.stringify({ qrPayload: invalidFormat }),
        })
      );
      expect(fmtRes.status).toBe(400);
    }

    // 7. Exact millisecond check-in window boundaries (inclusive at earliestAt & latestAt)
    const earliestMs = earlyRow!.startAt.getTime() - 30 * 60_000;
    const latestMs = earlyRow!.endAt.getTime() + 20 * 60_000;
    vi.useFakeTimers();
    try {
      const boundaryCases = [
        { t: earliestMs - 1, tooEarly: true, expired: false, withinWindow: false, canCheckInNow: false },
        { t: earliestMs, tooEarly: false, expired: false, withinWindow: true, canCheckInNow: true },
        { t: latestMs, tooEarly: false, expired: false, withinWindow: true, canCheckInNow: true },
        { t: latestMs + 1, tooEarly: false, expired: true, withinWindow: false, canCheckInNow: false },
      ];
      for (const c of boundaryCases) {
        vi.setSystemTime(new Date(c.t));
        const res = await staffLookupPost(
          new Request("https://bookyourplay.test/api/staff/bookings/lookup", {
            method: "POST",
            headers: SAME_ORIGIN,
            body: JSON.stringify({ bookingCode: earlyBookingCode }),
          })
        );
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data.checkInWindow.tooEarly).toBe(c.tooEarly);
        expect(data.checkInWindow.expired).toBe(c.expired);
        expect(data.checkInWindow.withinWindow).toBe(c.withinWindow);
        expect(data.checkInWindow.canCheckInNow).toBe(c.canCheckInNow);
      }
    } finally {
      vi.useRealTimers();
    }

    // 8. Inconsistent state: APPROVED row with checkedInAt already populated
    const [inconsistentRow] = await db
      .insert(marketplaceBookings)
      .values({
        bookingCode: "BYP-WIN-INCON",
        venueId: venue1Id,
        packageId: pkg1Id,
        customerId,
        customerName: "Inconsistent Player",
        customerPhone: "+919800011122",
        businessDate: windowDate,
        startAt: new Date(Date.now() - 10 * 60_000),
        endAt: new Date(Date.now() + 50 * 60_000),
        durationMinutes: 60,
        status: "APPROVED",
        checkedInAt: new Date(Date.now() - 5 * 60_000),
        subtotalPaise: 100000,
        totalPaise: 100000,
        reservationFeeMode: "NONE",
        reservationFeeStatus: "NOT_REQUIRED",
        reservationFeePaise: 0,
        remainingDuePaise: 100000,
        collectionStatus: "DUE",
      })
      .returning();
    try {
      const incRes = await staffLookupPost(
        new Request("https://bookyourplay.test/api/staff/bookings/lookup", {
          method: "POST",
          headers: SAME_ORIGIN,
          body: JSON.stringify({ bookingCode: "BYP-WIN-INCON" }),
        })
      );
      expect(incRes.status).toBe(200);
      const incData = await incRes.json();
      expect(incData.checkInWindow.alreadyCheckedIn).toBe(true);
      expect(incData.checkInWindow.canCheckInNow).toBe(false);
      // Status-based actions.canCheckIn remains backward-compatible, while check-in route blocks it
      expect(incData.actions.canCheckIn).toBe(true);

      const blockedCheckIn = await staffCheckInPost(
        new Request(
          `https://bookyourplay.test/api/staff/bookings/${inconsistentRow!.id}/check-in`,
          { method: "POST", headers: SAME_ORIGIN, body: "{}" }
        ),
        { params: Promise.resolve({ id: inconsistentRow!.id }) }
      );
      expect(blockedCheckIn.status).toBe(409);
      expect((await blockedCheckIn.json()).code).toBe("ALREADY_CHECKED_IN");
    } finally {
      await db
        .delete(marketplaceBookings)
        .where(eq(marketplaceBookings.id, inconsistentRow!.id));
    }
  });
});
