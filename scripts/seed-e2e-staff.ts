import fs from "node:fs";
import path from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { getDbRuntime } from "@/db";
import {
  adminUsers,
  commissionLedger,
  disputes,
  financialLedger,
  marketplaceBookings,
  owners,
  packages,
  receipts,
  refundAttempts,
  resourceAllocations,
  resources,
  reviews,
  roleAssignments,
  users,
  venuePricingRules,
  venueSchedules,
  venues,
} from "@/db/schema";
import { hashPassword } from "@/lib/crypto";
import { getAppEnv } from "@/lib/env";
import { signBookingQrPayload } from "@/lib/marketplace/qr";
import { formatDateInTimezone } from "@/lib/marketplace/timezone";
import {
  createOwnerAccount,
  createVenuePackage,
  createVenueResource,
  registerVenue,
  seedMarketplaceDefaults,
} from "@/lib/marketplace/venue-service";

const ALLOWED_LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const ALLOWED_TEST_DB_PATTERN = /^\/[a-z0-9_-]*(e2e|test|ci)[a-z0-9_-]*$/i;

function assertSafeE2eDatabase(): void {
  const appEnv = getAppEnv();
  if (appEnv === "production" || appEnv === "staging") {
    throw new Error(
      `Refusing to run Staff E2E seed in APP_ENV=${appEnv}. Only development/test E2E databases are permitted.`
    );
  }
  if (process.env.CASHFREE_ENV === "PRODUCTION") {
    throw new Error(
      "Refusing to run Staff E2E seed when CASHFREE_ENV=PRODUCTION."
    );
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "Refusing to run Staff E2E seed when NODE_ENV=production."
    );
  }

  const databaseUrl = process.env.DATABASE_URL?.trim() ?? "";
  if (!databaseUrl) {
    // Local PGlite mode — require explicit local directory (never empty/prod fallback)
    const pgliteDir = process.env.PGLITE_DATA_DIR?.trim() ?? "";
    if (!pgliteDir || !/(e2e|test)/i.test(pgliteDir)) {
      throw new Error(
        "Refusing to run Staff E2E seed without an explicit test/e2e PGLITE_DATA_DIR or local test DATABASE_URL."
      );
    }
    return;
  }

  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error("Refusing to run Staff E2E seed: invalid DATABASE_URL.");
  }

  if (!ALLOWED_LOCAL_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(
      `Refusing to run Staff E2E seed against non-local database host "${parsed.hostname}".`
    );
  }
  if (!ALLOWED_TEST_DB_PATTERN.test(parsed.pathname)) {
    throw new Error(
      `Refusing to run Staff E2E seed against non-test database name "${parsed.pathname}". Expected a name containing e2e, test, or ci.`
    );
  }
}

/**
 * Deterministic, repeatable E2E fixture seed script for Ground Staff Portal Playwright tests.
 * HARD-BLOCKED in production, staging, and non-local/non-test databases.
 */
async function main() {
  assertSafeE2eDatabase();

  const password = process.env.E2E_STAFF_PASSWORD || "StaffE2e!2027";
  const outPath =
    process.env.E2E_STAFF_FIXTURES_PATH ||
    path.resolve(process.cwd(), ".e2e-staff-fixtures.json");

  const runtime = await getDbRuntime();
  try {
    const { db } = runtime;
    const { cricketSportId } = await seedMarketplaceDefaults(db);

    const ensureAdmin = async (
      email: string,
      name: string,
      role: "SUPER_ADMIN" | "OWNER" | "MANAGER" | "STAFF"
    ) => {
      const [existing] = await db
        .select({ id: adminUsers.id })
        .from(adminUsers)
        .where(eq(adminUsers.email, email));
      if (existing) {
        await db
          .update(adminUsers)
          .set({
            name,
            role,
            passwordHash: hashPassword(password),
            isActive: true,
            failedLoginAttempts: 0,
            lockedUntil: null,
          })
          .where(eq(adminUsers.id, existing.id));
        return existing.id;
      }
      const [created] = await db
        .insert(adminUsers)
        .values({
          email,
          name,
          role,
          passwordHash: hashPassword(password),
          isActive: true,
        })
        .returning({ id: adminUsers.id });
      return created!.id;
    };

    const saId = await ensureAdmin(
      "p5e2e.sa@byp.test",
      "P5 E2E Super Admin",
      "SUPER_ADMIN"
    );
    const ownerId = await ensureAdmin(
      "p5e2e.owner@byp.test",
      "P5 E2E Owner",
      "OWNER"
    );
    const managerId = await ensureAdmin(
      "p5e2e.mgr@byp.test",
      "P5 E2E Manager",
      "MANAGER"
    );
    const staffFullId = await ensureAdmin(
      "p5e2e.staff.full@byp.test",
      "P5 Staff Full",
      "STAFF"
    );
    const staffNoViewId = await ensureAdmin(
      "p5e2e.staff.noview@byp.test",
      "P5 Staff NoView",
      "STAFF"
    );
    const staffApproveOnlyId = await ensureAdmin(
      "p5e2e.staff.approve@byp.test",
      "P5 Staff ApproveOnly",
      "STAFF"
    );
    const staffCheckInOnlyId = await ensureAdmin(
      "p5e2e.staff.checkin@byp.test",
      "P5 Staff CheckInOnly",
      "STAFF"
    );
    const staffCollectOnlyId = await ensureAdmin(
      "p5e2e.staff.collect@byp.test",
      "P5 Staff CollectOnly",
      "STAFF"
    );
    const staffNoShowOnlyId = await ensureAdmin(
      "p5e2e.staff.noshow@byp.test",
      "P5 Staff NoShowOnly",
      "STAFF"
    );

    // Ensure Owner account deterministically
    let [ownerAccount] = await db
      .select({ id: owners.id })
      .from(owners)
      .where(eq(owners.adminUserId, ownerId));
    if (!ownerAccount) {
      ownerAccount = await createOwnerAccount(
        db,
        { id: saId, role: "SUPER_ADMIN" },
        { adminUserId: ownerId, businessName: "P5 E2E Sports Club" }
      );
    }

    const ensureVenue = async (slug: string, name: string, city: string) => {
      const [existing] = await db
        .select({ id: venues.id })
        .from(venues)
        .where(eq(venues.slug, slug));
      if (existing) {
        await db
          .update(venues)
          .set({
            ownerId: ownerAccount!.id,
            name,
            city,
            timezone: "Asia/Kolkata",
            status: "ACTIVE",
            lateArrivalGraceMinutes: 15,
          })
          .where(eq(venues.id, existing.id));
        return existing.id;
      }
      const created = await registerVenue(
        db,
        { id: saId, role: "SUPER_ADMIN" },
        {
          ownerId: ownerAccount!.id,
          slug,
          name,
          city,
          timezone: "Asia/Kolkata",
          status: "ACTIVE",
          lateArrivalGraceMinutes: 15,
        }
      );
      return created.id;
    };

    const venueAId = await ensureVenue("p5e2e-turf-a", "Staff Turf A", "Nashik");
    const venueBId = await ensureVenue("p5e2e-turf-b", "Staff Turf B", "Nashik");
    const venueCId = await ensureVenue(
      "p5e2e-turf-c",
      "Staff Turf C (Unassigned)",
      "Pune"
    );

    const ensurePkg = async (venueId: string, code: string, name: string) => {
      let [resRow] = await db
        .select({ id: resources.id })
        .from(resources)
        .where(and(eq(resources.venueId, venueId), eq(resources.code, code)));
      if (!resRow) {
        resRow = await createVenueResource(
          db,
          { id: saId, role: "SUPER_ADMIN" },
          { venueId, sportId: cricketSportId, code, name }
        );
      }

      const pkgCode = `PK-${code}`;
      let [pkgRow] = await db
        .select({ id: packages.id })
        .from(packages)
        .where(and(eq(packages.venueId, venueId), eq(packages.code, pkgCode)));
      if (!pkgRow) {
        pkgRow = await createVenuePackage(
          db,
          { id: saId, role: "SUPER_ADMIN" },
          { venueId, code: pkgCode, name: `${name} Pack`, resourceIds: [resRow.id] }
        );
      }

      const existingSched = await db
        .select({ id: venueSchedules.id })
        .from(venueSchedules)
        .where(eq(venueSchedules.venueId, venueId));
      if (existingSched.length === 0) {
        await db.insert(venueSchedules).values({
          venueId,
          dayOfWeek: null,
          openMinuteOfDay: 300,
          totalOperatingMinutes: 1200,
          isClosed: false,
        });
      }

      const existingPrice = await db
        .select({ id: venuePricingRules.id })
        .from(venuePricingRules)
        .where(eq(venuePricingRules.venueId, venueId));
      if (existingPrice.length === 0) {
        await db.insert(venuePricingRules).values({
          venueId,
          dayType: "WEEKDAY",
          startMinute: 0,
          endMinute: 1440,
          ratePerHourPaise: 120000,
          label: "Standard",
        });
      }

      return pkgRow.id;
    };

    const pkgAId = await ensurePkg(venueAId, "PA", "Pitch A");
    const pkgBId = await ensurePkg(venueBId, "PB", "Pitch B");
    const pkgCId = await ensurePkg(venueCId, "PC", "Pitch C");

    // Reset role assignments deterministically for all E2E staff/manager actors
    const scopedAdminIds = [
      managerId,
      staffFullId,
      staffNoViewId,
      staffApproveOnlyId,
      staffCheckInOnlyId,
      staffCollectOnlyId,
      staffNoShowOnlyId,
    ];
    await db
      .delete(roleAssignments)
      .where(inArray(roleAssignments.adminUserId, scopedAdminIds));

    await db.insert(roleAssignments).values([
      {
        adminUserId: managerId,
        ownerId: ownerAccount.id,
        venueId: venueAId,
        role: "MANAGER",
        permissions: ["bookings.view"],
        isActive: true,
        assignedByAdminId: saId,
      },
      {
        adminUserId: staffFullId,
        ownerId: ownerAccount.id,
        venueId: venueAId,
        role: "STAFF",
        permissions: [
          "bookings.view",
          "bookings.approve",
          "checkin.qr",
          "collections.record",
          "noshow.mark",
        ],
        isActive: true,
        assignedByAdminId: saId,
      },
      {
        adminUserId: staffFullId,
        ownerId: ownerAccount.id,
        venueId: venueBId,
        role: "STAFF",
        permissions: ["bookings.view"],
        isActive: true,
        assignedByAdminId: saId,
      },
      {
        adminUserId: staffNoViewId,
        ownerId: ownerAccount.id,
        venueId: venueAId,
        role: "STAFF",
        permissions: ["checkin.qr"],
        isActive: true,
        assignedByAdminId: saId,
      },
      {
        adminUserId: staffApproveOnlyId,
        ownerId: ownerAccount.id,
        venueId: venueAId,
        role: "STAFF",
        permissions: ["bookings.view", "bookings.approve"],
        isActive: true,
        assignedByAdminId: saId,
      },
      {
        adminUserId: staffCheckInOnlyId,
        ownerId: ownerAccount.id,
        venueId: venueAId,
        role: "STAFF",
        permissions: ["bookings.view", "checkin.qr"],
        isActive: true,
        assignedByAdminId: saId,
      },
      {
        adminUserId: staffCollectOnlyId,
        ownerId: ownerAccount.id,
        venueId: venueAId,
        role: "STAFF",
        permissions: ["bookings.view", "collections.record"],
        isActive: true,
        assignedByAdminId: saId,
      },
      {
        adminUserId: staffNoShowOnlyId,
        ownerId: ownerAccount.id,
        venueId: venueAId,
        role: "STAFF",
        permissions: ["bookings.view", "noshow.mark"],
        isActive: true,
        assignedByAdminId: saId,
      },
    ]);

    let [cust] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.phoneE164, "+919876500111"));
    if (!cust) {
      const [createdCust] = await db
        .insert(users)
        .values({
          phoneE164: "+919876500111",
          username: "P5 E2E Player",
        })
        .returning({ id: users.id });
      cust = createdCust!;
    }

    // Clear previous bookings & child ledger/receipt rows strictly for the 3 isolated E2E venues so re-seeding is 100% repeatable
    const targetVenueIds = [venueAId, venueBId, venueCId];
    const existingBookings = await db
      .select({ id: marketplaceBookings.id })
      .from(marketplaceBookings)
      .where(inArray(marketplaceBookings.venueId, targetVenueIds));
    const existingBookingIds = existingBookings.map((b) => b.id);
    if (existingBookingIds.length > 0) {
      await db.delete(reviews).where(inArray(reviews.bookingId, existingBookingIds));
      await db.delete(disputes).where(inArray(disputes.bookingId, existingBookingIds));
      await db.delete(receipts).where(inArray(receipts.bookingId, existingBookingIds));
      await db
        .delete(refundAttempts)
        .where(inArray(refundAttempts.bookingId, existingBookingIds));
      await db
        .delete(commissionLedger)
        .where(inArray(commissionLedger.bookingId, existingBookingIds));
      await db
        .delete(financialLedger)
        .where(inArray(financialLedger.bookingId, existingBookingIds));
      await db
        .delete(resourceAllocations)
        .where(inArray(resourceAllocations.bookingId, existingBookingIds));
      await db
        .delete(marketplaceBookings)
        .where(inArray(marketplaceBookings.id, existingBookingIds));
    }

    const now = new Date();
    const todayIst = formatDateInTimezone(now, "Asia/Kolkata");
    const pageDate = "2027-09-01";
    const ms = now.getTime();

    const mkBooking = async (vals: {
      code: string;
      venueId: string;
      pkgId: string;
      name: string;
      date: string;
      startAt: Date;
      endAt: Date;
      status:
        | "PENDING_APPROVAL"
        | "APPROVED"
        | "ATTENDANCE_CONFIRMED"
        | "CHECKED_IN"
        | "COMPLETED";
      feePaise?: number;
      feeStatus?: "NOT_REQUIRED" | "PAID";
      deadlineAt?: Date | null;
      checkedInAt?: Date | null;
    }) => {
      const feePaise = vals.feePaise ?? 0;
      const feeStatus = vals.feeStatus ?? "NOT_REQUIRED";
      const [row] = await db
        .insert(marketplaceBookings)
        .values({
          bookingCode: vals.code,
          venueId: vals.venueId,
          packageId: vals.pkgId,
          customerId: cust!.id,
          customerName: vals.name,
          customerPhone: "+919876500111",
          venueTimezone: "Asia/Kolkata",
          businessDate: vals.date,
          startAt: vals.startAt,
          endAt: vals.endAt,
          durationMinutes: 60,
          status: vals.status,
          approvalDeadlineAt: vals.deadlineAt ?? null,
          checkedInAt: vals.checkedInAt ?? null,
          subtotalPaise: 120000,
          totalPaise: 120000,
          reservationFeeMode: feeStatus === "PAID" ? "MANDATORY" : "NONE",
          reservationFeeStatus: feeStatus,
          reservationFeePaise: feePaise,
          remainingDuePaise: 120000 - (feeStatus === "PAID" ? feePaise : 0),
          collectionStatus: "DUE",
        })
        .returning({
          id: marketplaceBookings.id,
          bookingCode: marketplaceBookings.bookingCode,
        });
      return row!;
    };

    // Dedicated read-only fixture records for Tests B, C, F (never mutated by D or E!)
    const bViewPending = await mkBooking({
      code: "GP-P5E2E-VPND",
      venueId: venueAId,
      pkgId: pkgAId,
      name: "ReadOnly Pending Player",
      date: todayIst,
      startAt: new Date(ms + 2 * 3600_000),
      endAt: new Date(ms + 3 * 3600_000),
      status: "PENDING_APPROVAL",
      deadlineAt: new Date(ms + 30 * 60_000),
      feePaise: 20000,
      feeStatus: "PAID",
    });
    const bViewApproved = await mkBooking({
      code: "GP-P5E2E-VAPP",
      venueId: venueAId,
      pkgId: pkgAId,
      name: "ReadOnly Approved Player",
      date: todayIst,
      startAt: new Date(ms + 2.5 * 3600_000),
      endAt: new Date(ms + 3.5 * 3600_000),
      status: "APPROVED",
    });
    const bViewCheckedIn = await mkBooking({
      code: "GP-P5E2E-VCHK",
      venueId: venueAId,
      pkgId: pkgAId,
      name: "ReadOnly CheckedIn Player",
      date: todayIst,
      startAt: new Date(ms - 20 * 60_000),
      endAt: new Date(ms + 40 * 60_000),
      status: "CHECKED_IN",
      checkedInAt: new Date(ms - 18 * 60_000),
    });

    // Dedicated mutable records for Test D (QR & Manual Check-In)
    const bQrReady = await mkBooking({
      code: "GP-P5E2E-QR1",
      venueId: venueAId,
      pkgId: pkgAId,
      name: "QR Ready Player",
      date: todayIst,
      startAt: new Date(ms - 5 * 60_000),
      endAt: new Date(ms + 55 * 60_000),
      status: "ATTENDANCE_CONFIRMED",
    });
    const bManualReady = await mkBooking({
      code: "GP-P5E2E-MAN1",
      venueId: venueAId,
      pkgId: pkgAId,
      name: "Manual Ready Player",
      date: todayIst,
      startAt: new Date(ms - 10 * 60_000),
      endAt: new Date(ms + 50 * 60_000),
      status: "APPROVED",
    });
    const bTooEarly = await mkBooking({
      code: "GP-P5E2E-ERL1",
      venueId: venueAId,
      pkgId: pkgAId,
      name: "Too Early Player",
      date: todayIst,
      startAt: new Date(ms + 6 * 3600_000),
      endAt: new Date(ms + 7 * 3600_000),
      status: "APPROVED",
    });
    const bExpiredWin = await mkBooking({
      code: "GP-P5E2E-EXW1",
      venueId: venueAId,
      pkgId: pkgAId,
      name: "Expired Window Player",
      date: todayIst,
      startAt: new Date(ms - 5 * 3600_000),
      endAt: new Date(ms - 4 * 3600_000),
      status: "APPROVED",
      feePaise: 20000,
      feeStatus: "PAID",
    });

    // Dedicated mutable records for Test E (Booking Actions)
    const bApprove = await mkBooking({
      code: "GP-P5E2E-APP1",
      venueId: venueAId,
      pkgId: pkgAId,
      name: "Approve Player",
      date: todayIst,
      startAt: new Date(ms + 3 * 3600_000),
      endAt: new Date(ms + 4 * 3600_000),
      status: "PENDING_APPROVAL",
      deadlineAt: new Date(ms + 25 * 60_000),
      feePaise: 20000,
      feeStatus: "PAID",
    });
    const bExpired = await mkBooking({
      code: "GP-P5E2E-EXP1",
      venueId: venueAId,
      pkgId: pkgAId,
      name: "Expired Pending Player",
      date: todayIst,
      startAt: new Date(ms + 4 * 3600_000),
      endAt: new Date(ms + 5 * 3600_000),
      status: "PENDING_APPROVAL",
      deadlineAt: new Date(ms - 10 * 60_000),
      feePaise: 20000,
      feeStatus: "PAID",
    });
    const bComplete = await mkBooking({
      code: "GP-P5E2E-COM1",
      venueId: venueAId,
      pkgId: pkgAId,
      name: "Complete Collect Player",
      date: todayIst,
      startAt: new Date(ms - 30 * 60_000),
      endAt: new Date(ms + 30 * 60_000),
      status: "CHECKED_IN",
      checkedInAt: new Date(ms - 25 * 60_000),
      feePaise: 20000,
      feeStatus: "PAID",
    });
    const bNoShow = await mkBooking({
      code: "GP-P5E2E-NOS1",
      venueId: venueAId,
      pkgId: pkgAId,
      name: "NoShow Player",
      date: todayIst,
      startAt: new Date(ms - 45 * 60_000),
      endAt: new Date(ms + 15 * 60_000),
      status: "APPROVED",
      feePaise: 20000,
      feeStatus: "PAID",
    });

    // Dedicated Venue B & C records (read-only)
    const bVenueB = await mkBooking({
      code: "GP-P5E2E-VNB1",
      venueId: venueBId,
      pkgId: pkgBId,
      name: "Turf B Player",
      date: todayIst,
      startAt: new Date(ms + 2 * 3600_000),
      endAt: new Date(ms + 3 * 3600_000),
      status: "PENDING_APPROVAL",
      deadlineAt: new Date(ms + 20 * 60_000),
    });
    const bVenueC = await mkBooking({
      code: "GP-P5E2E-VNC1",
      venueId: venueCId,
      pkgId: pkgCId,
      name: "Unassigned Venue Player",
      date: todayIst,
      startAt: new Date(ms + 2 * 3600_000),
      endAt: new Date(ms + 3 * 3600_000),
      status: "APPROVED",
    });

    // 55 bookings on pageDate for Test C pagination/filter/search verification (28 APPROVED, 27 COMPLETED)
    const pStart = new Date(`${pageDate}T04:00:00.000Z`);
    await db.insert(marketplaceBookings).values(
      Array.from({ length: 55 }, (_, i) => {
        const idx = String(i + 1).padStart(2, "0");
        return {
          bookingCode: `GP-PG-${idx}`,
          venueId: venueAId,
          packageId: pkgAId,
          customerId: cust!.id,
          customerName: `Page Player ${idx}`,
          customerPhone: "+919876500111",
          venueTimezone: "Asia/Kolkata",
          businessDate: pageDate,
          startAt: new Date(pStart.getTime() + i * 60_000),
          endAt: new Date(pStart.getTime() + (i + 60) * 60_000),
          durationMinutes: 60,
          status: i % 2 === 0 ? ("APPROVED" as const) : ("COMPLETED" as const),
          subtotalPaise: 100000,
          totalPaise: 100000,
          reservationFeeMode: "NONE" as const,
          reservationFeeStatus: "NOT_REQUIRED" as const,
          reservationFeePaise: 0,
          remainingDuePaise: 100000,
          collectionStatus: "DUE" as const,
        };
      })
    );

    const fixtures = {
      password,
      todayIst,
      pageDate,
      venues: {
        a: { id: venueAId, name: "Staff Turf A" },
        b: { id: venueBId, name: "Staff Turf B" },
        c: { id: venueCId, name: "Staff Turf C (Unassigned)" },
      },
      accounts: {
        sa: "p5e2e.sa@byp.test",
        owner: "p5e2e.owner@byp.test",
        manager: "p5e2e.mgr@byp.test",
        staffFull: "p5e2e.staff.full@byp.test",
        staffNoView: "p5e2e.staff.noview@byp.test",
        staffApproveOnly: "p5e2e.staff.approve@byp.test",
        staffCheckInOnly: "p5e2e.staff.checkin@byp.test",
        staffCollectOnly: "p5e2e.staff.collect@byp.test",
        staffNoShowOnly: "p5e2e.staff.noshow@byp.test",
      },
      bookings: {
        // Read-only (shared safely across B, C, F)
        viewPending: bViewPending,
        viewApproved: bViewApproved,
        viewCheckedIn: bViewCheckedIn,
        venueB: bVenueB,
        venueC: bVenueC,
        // Mutable exclusively by Test D
        qrReady: { ...bQrReady, qrPayload: signBookingQrPayload(bQrReady.bookingCode) },
        manualReady: bManualReady,
        tooEarly: bTooEarly,
        expiredWin: bExpiredWin,
        // Mutable exclusively by Test E
        approve: bApprove,
        expired: bExpired,
        complete: bComplete,
        noShow: bNoShow,
      },
    };

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(fixtures, null, 2), "utf8");
    console.log(JSON.stringify({ seeded: true, fixturesPath: outPath }));
  } finally {
    await runtime.close();
  }
}

main().catch((err) => {
  console.error("[STAFF E2E SEED FAILED]", err instanceof Error ? err.message : err);
  process.exit(1);
});
