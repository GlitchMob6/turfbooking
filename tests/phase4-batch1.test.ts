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
  auditLogs,
  pricingHistory,
  roleAssignments,
  venuePricingRules,
} from "@/db/schema";
import { getAssignedVenueIds } from "@/lib/marketplace/permissions";
import {
  createOwnerAccount,
  createVenuePackage,
  createVenueResource,
  registerVenue,
  seedMarketplaceDefaults,
} from "@/lib/marketplace/venue-service";
import { PATCH as venuePatch } from "@/app/api/admin/venues/[id]/route";
import { POST as pricingPost } from "@/app/api/owner/venues/[id]/pricing/route";
import {
  DELETE as pricingRuleDelete,
  PATCH as pricingRulePatch,
} from "@/app/api/owner/venues/[id]/pricing/[ruleId]/route";
import { PUT as schedulePut } from "@/app/api/owner/venues/[id]/schedules/route";

const SAME_ORIGIN = {
  "content-type": "application/json",
  origin: "https://bookyourplay.test",
  host: "bookyourplay.test",
};

describe("Phase 4 Batch 1 — Venue, Pricing, Schedule & Ownership Hardening", () => {
  const sa = {
    id: "",
    email: "p4b1.sa@byp.test",
    name: "SA P4",
    role: "SUPER_ADMIN" as const,
    sessionId: "s-sa",
  };
  const owner1 = {
    id: "",
    email: "p4b1.owner1@byp.test",
    name: "Owner 1",
    role: "OWNER" as const,
    sessionId: "s-o1",
  };
  const owner2 = {
    id: "",
    email: "p4b1.owner2@byp.test",
    name: "Owner 2",
    role: "OWNER" as const,
    sessionId: "s-o2",
  };
  const delegatedOwner = {
    id: "",
    email: "p4b1.delowner@byp.test",
    name: "Delegated Owner",
    role: "OWNER" as const,
    sessionId: "s-do",
  };
  const managerAllowed = {
    id: "",
    email: "p4b1.mgrok@byp.test",
    name: "Manager Allowed",
    role: "MANAGER" as const,
    sessionId: "s-mo",
  };
  const managerDenied = {
    id: "",
    email: "p4b1.mgrno@byp.test",
    name: "Manager Denied",
    role: "MANAGER" as const,
    sessionId: "s-mn",
  };
  const staff = {
    id: "",
    email: "p4b1.staff@byp.test",
    name: "Staff",
    role: "STAFF" as const,
    sessionId: "s-st",
  };

  let owner1RecordId = "";
  let venue1Id = "";
  let venue2Id = "";
  let pkg1Id = "";
  let pkg2Id = "";
  let res1Id = "";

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
    delegatedOwner.id = await mk(delegatedOwner.email, delegatedOwner.name, "OWNER");
    managerAllowed.id = await mk(managerAllowed.email, managerAllowed.name, "MANAGER");
    managerDenied.id = await mk(managerDenied.email, managerDenied.name, "MANAGER");
    staff.id = await mk(staff.email, staff.name, "STAFF");

    const o1 = await createOwnerAccount(db, { id: sa.id, role: "SUPER_ADMIN" }, {
      adminUserId: owner1.id,
      businessName: "Owner 1 Sports",
    });
    owner1RecordId = o1.id;
    const o2 = await createOwnerAccount(db, { id: sa.id, role: "SUPER_ADMIN" }, {
      adminUserId: owner2.id,
      businessName: "Owner 2 Sports",
    });

    const v1 = await registerVenue(db, { id: sa.id, role: "SUPER_ADMIN" }, {
      ownerId: o1.id,
      slug: "p4b1-v1",
      name: "Venue 1",
      slotStepMinutes: 60,
      minBookingMinutes: 60,
      maxBookingMinutes: 360,
    });
    const v2 = await registerVenue(db, { id: sa.id, role: "SUPER_ADMIN" }, {
      ownerId: o2.id,
      slug: "p4b1-v2",
      name: "Venue 2",
      slotStepMinutes: 60,
      minBookingMinutes: 60,
      maxBookingMinutes: 360,
    });
    venue1Id = v1.id;
    venue2Id = v2.id;

    const r1 = await createVenueResource(db, { id: sa.id, role: "SUPER_ADMIN" }, {
      venueId: venue1Id,
      sportId: cricketSportId,
      code: "G1",
      name: "Ground 1",
    });
    const r2 = await createVenueResource(db, { id: sa.id, role: "SUPER_ADMIN" }, {
      venueId: venue2Id,
      sportId: cricketSportId,
      code: "G1",
      name: "Ground 1",
    });
    res1Id = r1.id;

    pkg1Id = (
      await createVenuePackage(db, { id: sa.id, role: "SUPER_ADMIN" }, {
        venueId: venue1Id,
        code: "PKG1",
        name: "Package 1",
        resourceIds: [r1.id],
      })
    ).id;
    pkg2Id = (
      await createVenuePackage(db, { id: sa.id, role: "SUPER_ADMIN" }, {
        venueId: venue2Id,
        code: "PKG2",
        name: "Package 2",
        resourceIds: [r2.id],
      })
    ).id;

    await db.insert(roleAssignments).values([
      {
        adminUserId: managerAllowed.id,
        ownerId: o1.id,
        venueId: venue1Id,
        role: "MANAGER",
        permissions: ["schedules.manage"],
        isActive: true,
        assignedByAdminId: sa.id,
      },
      {
        adminUserId: managerDenied.id,
        ownerId: o1.id,
        venueId: venue1Id,
        role: "MANAGER",
        permissions: ["bookings.view"],
        isActive: true,
        assignedByAdminId: sa.id,
      },
      {
        adminUserId: staff.id,
        ownerId: o1.id,
        venueId: venue1Id,
        role: "STAFF",
        permissions: ["bookings.view", "checkin.qr"],
        isActive: true,
        assignedByAdminId: sa.id,
      },
    ]);
  });

  afterAll(async () => {
    mockState.admin = null;
    await resetDbRuntimeForTests();
  });

  it("validates venue timezone, durations, slotStep divisibility, cancelPolicy floor & SA-only fields", async () => {
    mockState.admin = owner1;

    const badTz = await venuePatch(
      new Request(`https://bookyourplay.test/api/admin/venues/${venue1Id}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ timezone: "Mars/Olympus" }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(badTz.status).toBe(400);

    const goodTz = await venuePatch(
      new Request(`https://bookyourplay.test/api/admin/venues/${venue1Id}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ timezone: "America/New_York" }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(goodTz.status).toBe(200);

    // Restore Asia/Kolkata
    await venuePatch(
      new Request(`https://bookyourplay.test/api/admin/venues/${venue1Id}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ timezone: "Asia/Kolkata" }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );

    const minGtMax = await venuePatch(
      new Request(`https://bookyourplay.test/api/admin/venues/${venue1Id}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ minBookingMinutes: 240, maxBookingMinutes: 120 }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(minGtMax.status).toBe(400);

    const badStep = await venuePatch(
      new Request(`https://bookyourplay.test/api/admin/venues/${venue1Id}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ slotStepMinutes: 45, minBookingMinutes: 60 }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(badStep.status).toBe(400);

    const weakPolicy = await venuePatch(
      new Request(`https://bookyourplay.test/api/admin/venues/${venue1Id}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          cancelPolicyJson: [
            { minHoursBefore: 24, refundPercent: 80 },
            { minHoursBefore: 4, refundPercent: 50 },
            { minHoursBefore: 0, refundPercent: 0 },
          ],
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(weakPolicy.status).toBe(400);
    expect((await weakPolicy.json()).code).toBe("CANCEL_POLICY_BELOW_PLATFORM_MINIMUM");

    const missingZeroTier = await venuePatch(
      new Request(`https://bookyourplay.test/api/admin/venues/${venue1Id}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          cancelPolicyJson: [{ minHoursBefore: 24, refundPercent: 100 }],
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(missingZeroTier.status).toBe(400);

    const generousPolicy = await venuePatch(
      new Request(`https://bookyourplay.test/api/admin/venues/${venue1Id}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          cancelPolicyJson: [
            { minHoursBefore: 24, refundPercent: 100 },
            { minHoursBefore: 4, refundPercent: 75 },
            { minHoursBefore: 0, refundPercent: 25 },
          ],
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(generousPolicy.status).toBe(200);

    const saOnlyBlocked = await venuePatch(
      new Request(`https://bookyourplay.test/api/admin/venues/${venue1Id}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ status: "ACTIVE" }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(saOnlyBlocked.status).toBe(403);
  });

  it("enforces pricing bounds, scope isolation, overlap rejection, PATCH/DELETE & pricing_history", async () => {
    const { db } = await getDbRuntime();
    mockState.admin = owner1;

    // Invalid start >= end
    const badSpan = await pricingPost(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          dayType: "WEEKDAY",
          startMinute: 600,
          endMinute: 600,
          ratePerHourPaise: 100000,
          label: "Bad",
          reason: "Invalid test",
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(badSpan.status).toBe(400);

    // Out-of-range minutes
    const badRange = await pricingPost(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          dayType: "WEEKDAY",
          startMinute: 0,
          endMinute: 1500,
          ratePerHourPaise: 100000,
          label: "Range",
          reason: "Invalid range",
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(badRange.status).toBe(400);

    // Both resourceId and packageId rejected
    const bothScope = await pricingPost(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          dayType: "WEEKDAY",
          startMinute: 0,
          endMinute: 360,
          ratePerHourPaise: 100000,
          label: "Both",
          resourceId: res1Id,
          packageId: pkg1Id,
          reason: "Invalid dual scope",
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(bothScope.status).toBe(400);

    // Cross-venue packageId rejected
    const crossPkg = await pricingPost(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          dayType: "WEEKDAY",
          startMinute: 0,
          endMinute: 360,
          ratePerHourPaise: 100000,
          label: "Cross",
          packageId: pkg2Id,
          reason: "Cross venue pkg",
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(crossPkg.status).toBe(404);

    // Valid default rule [0, 360)
    const r1Res = await pricingPost(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          dayType: "WEEKDAY",
          startMinute: 0,
          endMinute: 360,
          ratePerHourPaise: 100000,
          label: "Morning",
          reason: "Initial rate",
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(r1Res.status).toBe(201);
    const { rule: rule1 } = (await r1Res.json()) as { rule: { id: string } };

    // Overlapping default rule [300, 600) -> 409
    const overlapRes = await pricingPost(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          dayType: "WEEKDAY",
          startMinute: 300,
          endMinute: 600,
          ratePerHourPaise: 120000,
          label: "Overlap",
          reason: "Should fail",
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(overlapRes.status).toBe(409);
    expect((await overlapRes.json()).code).toBe("PRICING_RULE_OVERLAP");

    // Adjacent non-overlapping default rule [360, 720) -> 201
    const adjRes = await pricingPost(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          dayType: "WEEKDAY",
          startMinute: 360,
          endMinute: 720,
          ratePerHourPaise: 120000,
          label: "Afternoon",
          reason: "Adjacent rate",
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(adjRes.status).toBe(201);

    // Same window [0, 360) scoped to pkg1Id -> 201 (distinct scope)
    const scopedRes = await pricingPost(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          dayType: "WEEKDAY",
          startMinute: 0,
          endMinute: 360,
          ratePerHourPaise: 150000,
          label: "Pkg1 Morning",
          packageId: pkg1Id,
          reason: "Package override",
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(scopedRes.status).toBe(201);

    // Cross-venue PATCH / DELETE using owner2 on venue1's rule -> 403/404
    mockState.admin = owner2;
    const crossVenuePatch = await pricingRulePatch(
      new Request(
        `https://bookyourplay.test/api/owner/venues/${venue2Id}/pricing/${rule1.id}`,
        {
          method: "PATCH",
          headers: SAME_ORIGIN,
          body: JSON.stringify({ ratePerHourPaise: 99900, reason: "Hijack attempt" }),
        }
      ),
      { params: Promise.resolve({ id: venue2Id, ruleId: rule1.id }) }
    );
    expect(crossVenuePatch.status).toBe(404);

    // Valid PATCH by owner1 records pricing_history
    mockState.admin = owner1;
    const patchOk = await pricingRulePatch(
      new Request(
        `https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing/${rule1.id}`,
        {
          method: "PATCH",
          headers: SAME_ORIGIN,
          body: JSON.stringify({ ratePerHourPaise: 110000, reason: "Peak tune" }),
        }
      ),
      { params: Promise.resolve({ id: venue1Id, ruleId: rule1.id }) }
    );
    expect(patchOk.status).toBe(200);

    // Soft DELETE by owner1 preserves history and deactivates rule
    const delOk = await pricingRuleDelete(
      new Request(
        `https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing/${rule1.id}?reason=Retiring`,
        { method: "DELETE", headers: SAME_ORIGIN }
      ),
      { params: Promise.resolve({ id: venue1Id, ruleId: rule1.id }) }
    );
    expect(delOk.status).toBe(200);
    const [dbRule] = await db
      .select()
      .from(venuePricingRules)
      .where(eq(venuePricingRules.id, rule1.id));
    expect(dbRule!.isActive).toBe(false);

    const hist = await db
      .select()
      .from(pricingHistory)
      .where(eq(pricingHistory.pricingRuleId, rule1.id));
    expect(hist.length).toBe(3); // create + patch + delete
  });

  it("validates schedules, enforces MANAGER schedules.manage & writes audit_logs only on success", async () => {
    const { db } = await getDbRuntime();

    // Manager without schedules.manage -> 403
    mockState.admin = managerDenied;
    const mgrDeniedRes = await schedulePut(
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
    expect(mgrDeniedRes.status).toBe(403);

    // STAFF -> 403
    mockState.admin = staff;
    const staffRes = await schedulePut(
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
    expect(staffRes.status).toBe(403);

    // Manager WITH schedules.manage: invalid operating span -> 400 and ZERO audit logs
    mockState.admin = managerAllowed;
    const badSpan = await schedulePut(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/schedules`, {
        method: "PUT",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          dayOfWeek: null,
          openMinuteOfDay: 300,
          totalOperatingMinutes: 1230, // not multiple of slotStepMinutes=60
          isClosed: false,
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(badSpan.status).toBe(400);

    const logsBefore = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.entityType, "VENUE"),
          eq(auditLogs.entityId, venue1Id)
        )
      );
    expect(logsBefore.filter((l) => l.action.startsWith("VENUE_SCHEDULE_"))).toHaveLength(0);

    // Valid overnight schedule -> 200 and writes VENUE_SCHEDULE_CREATED
    const okRes = await schedulePut(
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
    expect(okRes.status).toBe(200);

    // Subsequent update writes VENUE_SCHEDULE_UPDATED
    const updRes = await schedulePut(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/schedules`, {
        method: "PUT",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          dayOfWeek: null,
          openMinuteOfDay: 360,
          totalOperatingMinutes: 1080,
          isClosed: false,
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(updRes.status).toBe(200);

    const logsAfter = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.entityType, "VENUE"),
          eq(auditLogs.entityId, venue1Id)
        )
      );
    const schedLogs = logsAfter.filter((l) => l.action.startsWith("VENUE_SCHEDULE_"));
    expect(schedLogs.map((l) => l.action)).toEqual([
      "VENUE_SCHEDULE_CREATED",
      "VENUE_SCHEDULE_UPDATED",
    ]);
  });

  it("aligns getAssignedVenueIds() with direct adminUserId and active roleAssignments OWNER ownership", async () => {
    const { db } = await getDbRuntime();

    // Direct owner1 sees venue1 only (not venue2)
    expect(await getAssignedVenueIds(db, { id: owner1.id, role: "OWNER" })).toEqual([
      venue1Id,
    ]);
    // Direct owner2 sees venue2 only (cross-owner isolation)
    expect(await getAssignedVenueIds(db, { id: owner2.id, role: "OWNER" })).toEqual([
      venue2Id,
    ]);

    // Delegated owner initially sees nothing
    expect(
      await getAssignedVenueIds(db, { id: delegatedOwner.id, role: "OWNER" })
    ).toEqual([]);

    // Grant active owner-level roleAssignment + duplicate venue-level assignment
    await db.insert(roleAssignments).values([
      {
        adminUserId: delegatedOwner.id,
        ownerId: owner1RecordId,
        venueId: null,
        role: "OWNER",
        permissions: [],
        isActive: true,
        assignedByAdminId: sa.id,
      },
      {
        adminUserId: delegatedOwner.id,
        ownerId: owner1RecordId,
        venueId: venue1Id,
        role: "OWNER",
        permissions: [],
        isActive: true,
        assignedByAdminId: sa.id,
      },
      // Inactive assignment to venue2 must NOT grant access
      {
        adminUserId: delegatedOwner.id,
        ownerId: null,
        venueId: venue2Id,
        role: "OWNER",
        permissions: [],
        isActive: false,
        assignedByAdminId: sa.id,
      },
    ]);

    const delegatedIds = await getAssignedVenueIds(db, {
      id: delegatedOwner.id,
      role: "OWNER",
    });
    expect(delegatedIds).toEqual([venue1Id]); // deduplicated, excludes inactive venue2

    // Deactivating assignment revokes access immediately
    await db
      .update(roleAssignments)
      .set({ isActive: false })
      .where(eq(roleAssignments.adminUserId, delegatedOwner.id));
    expect(
      await getAssignedVenueIds(db, { id: delegatedOwner.id, role: "OWNER" })
    ).toEqual([]);
  });

  it("enforces exact B-1 ownership parity across venue-only, dual-scoped, and owner-wide roleAssignments on real routes", async () => {
    const { db } = await getDbRuntime();

    // Create a second venue under owner1 so we can prove venue-scoped assignments never leak to owner1's other venues
    const v1b = await registerVenue(
      db,
      { id: sa.id, role: "SUPER_ADMIN" },
      {
        ownerId: owner1RecordId,
        slug: "p4b1-v1b",
        name: "Venue 1B",
        slotStepMinutes: 60,
        minBookingMinutes: 60,
        maxBookingMinutes: 360,
      }
    );

    // Clear prior delegatedOwner rows
    await db
      .delete(roleAssignments)
      .where(eq(roleAssignments.adminUserId, delegatedOwner.id));

    // Case 1: venueId-only assignment with ownerId = null grants access strictly to venue1Id (both list & route guard)
    await db.insert(roleAssignments).values({
      adminUserId: delegatedOwner.id,
      ownerId: null,
      venueId: venue1Id,
      role: "OWNER",
      permissions: [],
      isActive: true,
      assignedByAdminId: sa.id,
    });
    expect(
      await getAssignedVenueIds(db, { id: delegatedOwner.id, role: "OWNER" })
    ).toEqual([venue1Id]);

    mockState.admin = delegatedOwner;
    const allowV1 = await venuePatch(
      new Request(`https://bookyourplay.test/api/admin/venues/${venue1Id}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ description: "Delegated venue-only update" }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(allowV1.status).toBe(200);

    const denyV1b = await venuePatch(
      new Request(`https://bookyourplay.test/api/admin/venues/${v1b.id}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ description: "Should be denied" }),
      }),
      { params: Promise.resolve({ id: v1b.id }) }
    );
    expect(denyV1b.status).toBe(403);

    const denyV2 = await venuePatch(
      new Request(`https://bookyourplay.test/api/admin/venues/${venue2Id}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ description: "Cross-owner denied" }),
      }),
      { params: Promise.resolve({ id: venue2Id }) }
    );
    expect(denyV2.status).toBe(403);

    // Case 2: assignment with BOTH ownerId AND venueId remains strictly venue-specific (never grants v1b!)
    await db
      .update(roleAssignments)
      .set({ ownerId: owner1RecordId, venueId: venue1Id })
      .where(eq(roleAssignments.adminUserId, delegatedOwner.id));
    expect(
      await getAssignedVenueIds(db, { id: delegatedOwner.id, role: "OWNER" })
    ).toEqual([venue1Id]);
    const dualDenyV1b = await venuePatch(
      new Request(`https://bookyourplay.test/api/admin/venues/${v1b.id}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ description: "Dual scope must NOT expand" }),
      }),
      { params: Promise.resolve({ id: v1b.id }) }
    );
    expect(dualDenyV1b.status).toBe(403);

    // Case 3: owner-wide assignment (ownerId set, venueId NULL) grants BOTH venue1 and v1b, never venue2
    await db
      .update(roleAssignments)
      .set({ ownerId: owner1RecordId, venueId: null })
      .where(eq(roleAssignments.adminUserId, delegatedOwner.id));
    const wideIds = await getAssignedVenueIds(db, {
      id: delegatedOwner.id,
      role: "OWNER",
    });
    expect(new Set(wideIds)).toEqual(new Set([venue1Id, v1b.id]));

    const wideAllowV1b = await venuePatch(
      new Request(`https://bookyourplay.test/api/admin/venues/${v1b.id}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ description: "Owner-wide allowed" }),
      }),
      { params: Promise.resolve({ id: v1b.id }) }
    );
    expect(wideAllowV1b.status).toBe(200);
    const wideDenyV2 = await venuePatch(
      new Request(`https://bookyourplay.test/api/admin/venues/${venue2Id}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ description: "Cross-owner still denied" }),
      }),
      { params: Promise.resolve({ id: venue2Id }) }
    );
    expect(wideDenyV2.status).toBe(403);
  });

  it("serializes concurrent pricing POST/PATCH/DELETE, supports resource scope & reactivation overlap checks (B-2, B-3, B-5)", async () => {
    const { db } = await getDbRuntime();
    mockState.admin = owner1;

    // Concurrent overlapping POSTs in [900, 1200) -> at most 1 succeeds (201), other gets 409
    const [p1, p2] = await Promise.all([
      pricingPost(
        new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing`, {
          method: "POST",
          headers: SAME_ORIGIN,
          body: JSON.stringify({
            dayType: "WEEKEND",
            startMinute: 900,
            endMinute: 1200,
            ratePerHourPaise: 140000,
            label: "Race A",
            reason: "Concurrent POST A",
          }),
        }),
        { params: Promise.resolve({ id: venue1Id }) }
      ),
      pricingPost(
        new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing`, {
          method: "POST",
          headers: SAME_ORIGIN,
          body: JSON.stringify({
            dayType: "WEEKEND",
            startMinute: 960,
            endMinute: 1200,
            ratePerHourPaise: 150000,
            label: "Race B",
            reason: "Concurrent POST B",
          }),
        }),
        { params: Promise.resolve({ id: venue1Id }) }
      ),
    ]);
    const postStatuses = [p1.status, p2.status].sort();
    expect(postStatuses).toEqual([201, 409]);

    // Create two non-overlapping WEEKEND rules and race concurrent PATCHes into [1200, 1380)
    const rARes = await pricingPost(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          dayType: "WEEKEND",
          startMinute: 0,
          endMinute: 300,
          ratePerHourPaise: 100000,
          label: "WK Early",
          reason: "Seed race A",
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    const rBRes = await pricingPost(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          dayType: "WEEKEND",
          startMinute: 300,
          endMinute: 600,
          ratePerHourPaise: 100000,
          label: "WK Mid",
          reason: "Seed race B",
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    const rA = ((await rARes.json()) as { rule: { id: string } }).rule;
    const rB = ((await rBRes.json()) as { rule: { id: string } }).rule;

    const [pa1, pa2] = await Promise.all([
      pricingRulePatch(
        new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing/${rA.id}`, {
          method: "PATCH",
          headers: SAME_ORIGIN,
          body: JSON.stringify({ startMinute: 1200, endMinute: 1380, reason: "Move A" }),
        }),
        { params: Promise.resolve({ id: venue1Id, ruleId: rA.id }) }
      ),
      pricingRulePatch(
        new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing/${rB.id}`, {
          method: "PATCH",
          headers: SAME_ORIGIN,
          body: JSON.stringify({ startMinute: 1260, endMinute: 1440, reason: "Move B" }),
        }),
        { params: Promise.resolve({ id: venue1Id, ruleId: rB.id }) }
      ),
    ]);
    expect([pa1.status, pa2.status].sort()).toEqual([200, 409]);

    // Resource-scoped overlap rejection
    const rs1 = await pricingPost(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          dayType: "WEEKEND",
          startMinute: 0,
          endMinute: 360,
          ratePerHourPaise: 130000,
          label: "Res1 Morning",
          resourceId: res1Id,
          reason: "Resource scope",
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(rs1.status).toBe(201);
    const rs1Id = ((await rs1.json()) as { rule: { id: string } }).rule.id;

    const rsOverlap = await pricingPost(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          dayType: "WEEKEND",
          startMinute: 180,
          endMinute: 420,
          ratePerHourPaise: 135000,
          label: "Res1 Overlap",
          resourceId: res1Id,
          reason: "Should fail",
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(rsOverlap.status).toBe(409);

    // Concurrent PATCH + DELETE on rs1 (DELETE accepts optional JSON body reason — B-5)
    const [racePatch, raceDel] = await Promise.all([
      pricingRulePatch(
        new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing/${rs1Id}`, {
          method: "PATCH",
          headers: SAME_ORIGIN,
          body: JSON.stringify({ ratePerHourPaise: 145000, reason: "Race rate" }),
        }),
        { params: Promise.resolve({ id: venue1Id, ruleId: rs1Id }) }
      ),
      pricingRuleDelete(
        new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing/${rs1Id}`, {
          method: "DELETE",
          headers: SAME_ORIGIN,
          body: JSON.stringify({ reason: "Race retire via JSON" }),
        }),
        { params: Promise.resolve({ id: venue1Id, ruleId: rs1Id }) }
      ),
    ]);
    expect(racePatch.status).toBe(200);
    expect(raceDel.status).toBe(200);
    const [finalRs1] = await db
      .select()
      .from(venuePricingRules)
      .where(eq(venuePricingRules.id, rs1Id));
    expect(finalRs1!.isActive).toBe(false);
    const rs1History = await db
      .select()
      .from(pricingHistory)
      .where(eq(pricingHistory.pricingRuleId, rs1Id));
    expect(rs1History.some((h) => h.reason === "Race retire via JSON")).toBe(true);

    // Reactivating deactivated rs1 into an overlapping slot -> 409 PRICING_RULE_OVERLAP
    const rs2 = await pricingPost(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing`, {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          dayType: "WEEKEND",
          startMinute: 0,
          endMinute: 360,
          ratePerHourPaise: 160000,
          label: "Res1 Replacement",
          resourceId: res1Id,
          reason: "Replaces retired rule",
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(rs2.status).toBe(201);

    const reactivate = await pricingRulePatch(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/pricing/${rs1Id}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ isActive: true, reason: "Reactivate conflict" }),
      }),
      { params: Promise.resolve({ id: venue1Id, ruleId: rs1Id }) }
    );
    expect(reactivate.status).toBe(409);
    expect((await reactivate.json()).code).toBe("PRICING_RULE_OVERLAP");
  });

  it("enforces intermediate cancel tier check, sorted persistence, partial PATCH & slotStep schedule compatibility (B-4)", async () => {
    mockState.admin = owner1;

    // Intermediate weaker tier (10h+: 40%, weaker than platform 50% at 10h) -> 400
    const weakerMid = await venuePatch(
      new Request(`https://bookyourplay.test/api/admin/venues/${venue1Id}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          cancelPolicyJson: [
            { minHoursBefore: 24, refundPercent: 100 },
            { minHoursBefore: 10, refundPercent: 40 },
            { minHoursBefore: 4, refundPercent: 50 },
            { minHoursBefore: 0, refundPercent: 0 },
          ],
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(weakerMid.status).toBe(400);
    expect((await weakerMid.json()).code).toBe("CANCEL_POLICY_BELOW_PLATFORM_MINIMUM");

    // Unsorted valid tiers are stored sorted descending
    const unsortedOk = await venuePatch(
      new Request(`https://bookyourplay.test/api/admin/venues/${venue1Id}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          cancelPolicyJson: [
            { minHoursBefore: 0, refundPercent: 10 },
            { minHoursBefore: 12, refundPercent: 80 },
            { minHoursBefore: 4, refundPercent: 60 },
            { minHoursBefore: 24, refundPercent: 100 },
          ],
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(unsortedOk.status).toBe(200);
    const savedPolicy = (await unsortedOk.json()).venue.cancelPolicyJson as Array<{
      minHoursBefore: number;
    }>;
    expect(savedPolicy.map((t) => t.minHoursBefore)).toEqual([24, 12, 4, 0]);

    // Partial PATCH touching only minBookingMinutes against existing maxBookingMinutes=360 -> 400
    const partialBad = await venuePatch(
      new Request(`https://bookyourplay.test/api/admin/venues/${venue1Id}`, {
        method: "PATCH",
        headers: SAME_ORIGIN,
        body: JSON.stringify({ minBookingMinutes: 480 }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(partialBad.status).toBe(400);

    // Closed schedule with non-divisible totalOperatingMinutes is allowed
    const closedNonDiv = await schedulePut(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/schedules`, {
        method: "PUT",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          dayOfWeek: 0,
          openMinuteOfDay: 300,
          totalOperatingMinutes: 1230,
          isClosed: true,
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    expect(closedNonDiv.status).toBe(200);

    // B-4: Changing slotStepMinutes to 90 when existing open schedule (1080 min) works,
    // wait: first set an open schedule of 1020 min (multiple of 60, NOT multiple of 90)
    await schedulePut(
      new Request(`https://bookyourplay.test/api/owner/venues/${venue1Id}/schedules`, {
        method: "PUT",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          dayOfWeek: 1,
          openMinuteOfDay: 300,
          totalOperatingMinutes: 1020,
          isClosed: false,
        }),
      }),
      { params: Promise.resolve({ id: venue1Id }) }
    );
    const badSlotStepChange = await venuePatch(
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
    expect(badSlotStepChange.status).toBe(400);
    expect((await badSlotStepChange.json()).code).toBe("SCHEDULE_SLOT_STEP_MISMATCH");
  });
});
