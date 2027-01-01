import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { eq } from "drizzle-orm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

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

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));

import { getDbRuntime, resetDbRuntimeForTests } from "@/db";
import {
  adminUsers,
  marketplaceBookings,
  roleAssignments,
  users,
} from "@/db/schema";
import { createPendingBookingWithAllocations } from "@/lib/marketplace/allocation";
import {
  createOwnerAccount,
  createVenuePackage,
  createVenueResource,
  registerVenue,
  seedMarketplaceDefaults,
} from "@/lib/marketplace/venue-service";
import { POST as createStaffPost } from "@/app/api/admin/staff/route";
import { GET as staffMeGet } from "@/app/api/staff/me/route";
import { POST as approvePost } from "@/app/api/owner/bookings/[id]/approve/route";
import {
  OwnerPortalClient,
  resolveCanApproveForVenue,
} from "@/components/marketplace/OwnerPortalClient";

const SAME_ORIGIN = {
  "content-type": "application/json",
  origin: "https://bookyourplay.test",
  host: "bookyourplay.test",
};

describe("STAFF bookings.approve permission remediation (backend + frontend)", () => {
  const sa = {
    id: "",
    email: "sa.perm@byp.test",
    name: "SA Perm",
    role: "SUPER_ADMIN" as const,
    sessionId: "s-sa",
  };
  const owner = {
    id: "",
    email: "owner.perm@byp.test",
    name: "Owner Perm",
    role: "OWNER" as const,
    sessionId: "s-owner",
  };

  let venueId = "";
  let otherVenueId = "";
  let pkgId = "";
  let customerId = "";

  beforeAll(async () => {
    const { db } = await getDbRuntime();
    const { cricketSportId } = await seedMarketplaceDefaults(db);

    const [saRow] = await db
      .insert(adminUsers)
      .values({
        email: sa.email,
        name: sa.name,
        role: "SUPER_ADMIN",
        passwordHash: "scrypt:test:hash",
      })
      .returning();
    const [ownerRow] = await db
      .insert(adminUsers)
      .values({
        email: owner.email,
        name: owner.name,
        role: "OWNER",
        passwordHash: "scrypt:test:hash",
      })
      .returning();
    sa.id = saRow!.id;
    owner.id = ownerRow!.id;

    const ownerRecord = await createOwnerAccount(
      db,
      { id: sa.id, role: "SUPER_ADMIN" },
      { adminUserId: owner.id, businessName: "Perm Arena" }
    );
    const v1 = await registerVenue(
      db,
      { id: sa.id, role: "SUPER_ADMIN" },
      { ownerId: ownerRecord.id, slug: "perm-v1", name: "Perm V1", city: "Nashik" }
    );
    const v2 = await registerVenue(
      db,
      { id: sa.id, role: "SUPER_ADMIN" },
      { ownerId: ownerRecord.id, slug: "perm-v2", name: "Perm V2", city: "Nashik" }
    );
    venueId = v1.id;
    otherVenueId = v2.id;

    const r = await createVenueResource(
      db,
      { id: owner.id, role: "OWNER" },
      { venueId, sportId: cricketSportId, code: "G1", name: "Ground 1" }
    );
    pkgId = (
      await createVenuePackage(
        db,
        { id: owner.id, role: "OWNER" },
        { venueId, code: "PKG-G1", name: "Ground 1", resourceIds: [r.id] }
      )
    ).id;

    const [c] = await db
      .insert(users)
      .values({
        email: "player.perm@byp.test",
        phoneE164: "+919123456789",
        username: "Player Perm",
      })
      .returning();
    customerId = c!.id;
  });

  afterAll(async () => {
    mockState.admin = null;
    await resetDbRuntimeForTests();
  });

  async function seedPendingBooking(code: string, day: number) {
    const { db } = await getDbRuntime();
    const startAt = new Date(`2027-07-${String(day).padStart(2, "0")}T10:00:00.000Z`);
    const endAt = new Date(`2027-07-${String(day).padStart(2, "0")}T11:00:00.000Z`);
    const created = await createPendingBookingWithAllocations(db, {
      bookingCode: code,
      venueId,
      packageId: pkgId,
      customerId,
      customerName: "Player Perm",
      customerPhone: "+919123456789",
      venueTimezone: "Asia/Kolkata",
      businessDate: startAt.toISOString().slice(0, 10),
      startAt,
      endAt,
      totalPaise: 100000,
    });
    await db
      .update(marketplaceBookings)
      .set({ status: "PENDING_APPROVAL" })
      .where(eq(marketplaceBookings.id, created.bookingId));
    return created.bookingId;
  }

  it("does NOT grant bookings.approve to newly created STAFF by default and blocks approval", async () => {
    const { db } = await getDbRuntime();
    mockState.admin = sa;

    const res = await createStaffPost(
      new Request("https://bookyourplay.test/api/admin/staff", {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          email: "default.staff@byp.test",
          name: "Default Staff",
          password: "StrongPassword123",
          role: "STAFF",
          venueId,
        }),
      })
    );
    expect(res.status).toBe(201);
    const { staff } = (await res.json()) as { staff: { id: string; email: string; name: string } };

    // Verify stored assignment excludes bookings.approve
    const [assignment] = await db
      .select()
      .from(roleAssignments)
      .where(eq(roleAssignments.adminUserId, staff.id));
    expect(assignment!.permissions).toContain("bookings.view");
    expect(assignment!.permissions).not.toContain("bookings.approve");

    // Verify /api/staff/me does NOT inject bookings.approve
    mockState.admin = {
      id: staff.id,
      email: staff.email,
      name: staff.name,
      role: "STAFF",
      sessionId: "s-default-staff",
    };
    const meRes = await staffMeGet(
      new Request("https://bookyourplay.test/api/staff/me")
    );
    expect(meRes.status).toBe(200);
    const meData = (await meRes.json()) as {
      user: { assignedVenues: Array<{ venueId: string; permissions: string[] }> };
    };
    expect(meData.user.assignedVenues[0]!.permissions).not.toContain(
      "bookings.approve"
    );

    // Verify backend blocks approve request (403)
    const bookingId = await seedPendingBooking("BYP-PERM-DEF", 1);
    const approveRes = await approvePost(
      new Request(`https://bookyourplay.test/api/owner/bookings/${bookingId}/approve`, {
        method: "POST",
        headers: SAME_ORIGIN,
      }),
      { params: Promise.resolve({ id: bookingId }) }
    );
    expect(approveRes.status).toBe(403);
  });

  it("allows STAFF explicitly granted bookings.approve and sanitizes invalid permissions", async () => {
    const { db } = await getDbRuntime();
    mockState.admin = sa;

    const res = await createStaffPost(
      new Request("https://bookyourplay.test/api/admin/staff", {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          email: "approver.staff@byp.test",
          name: "Approver Staff",
          password: "StrongPassword123",
          role: "STAFF",
          venueId,
          permissions: ["bookings.view", "bookings.approve", "superadmin.fake"],
        }),
      })
    );
    expect(res.status).toBe(201);
    const { staff } = (await res.json()) as { staff: { id: string; email: string; name: string } };

    const [assignment] = await db
      .select()
      .from(roleAssignments)
      .where(eq(roleAssignments.adminUserId, staff.id));
    expect(assignment!.permissions).toEqual(["bookings.view", "bookings.approve"]);

    mockState.admin = {
      id: staff.id,
      email: staff.email,
      name: staff.name,
      role: "STAFF",
      sessionId: "s-approver-staff",
    };
    const meRes = await staffMeGet(
      new Request("https://bookyourplay.test/api/staff/me")
    );
    const meData = (await meRes.json()) as {
      user: { assignedVenues: Array<{ permissions: string[] }> };
    };
    expect(meData.user.assignedVenues[0]!.permissions).toContain("bookings.approve");

    const bookingId = await seedPendingBooking("BYP-PERM-EXP", 2);
    const approveRes = await approvePost(
      new Request(`https://bookyourplay.test/api/owner/bookings/${bookingId}/approve`, {
        method: "POST",
        headers: SAME_ORIGIN,
      }),
      { params: Promise.resolve({ id: bookingId }) }
    );
    expect(approveRes.status).toBe(200);
    expect((await approveRes.json()).booking.status).toBe("APPROVED");
  });

  it("preserves default bookings.approve for MANAGER, OWNER, and SUPER_ADMIN", async () => {
    const { db } = await getDbRuntime();
    mockState.admin = sa;

    const mgrRes = await createStaffPost(
      new Request("https://bookyourplay.test/api/admin/staff", {
        method: "POST",
        headers: SAME_ORIGIN,
        body: JSON.stringify({
          email: "default.mgr@byp.test",
          name: "Default Manager",
          password: "StrongPassword123",
          role: "MANAGER",
          venueId,
        }),
      })
    );
    expect(mgrRes.status).toBe(201);
    const { staff: mgr } = (await mgrRes.json()) as { staff: { id: string } };
    const [mgrAssign] = await db
      .select()
      .from(roleAssignments)
      .where(eq(roleAssignments.adminUserId, mgr.id));
    expect(mgrAssign!.permissions).toContain("bookings.approve");

    const bookingId = await seedPendingBooking("BYP-PERM-OWN", 3);
    mockState.admin = owner;
    const ownerApprove = await approvePost(
      new Request(`https://bookyourplay.test/api/owner/bookings/${bookingId}/approve`, {
        method: "POST",
        headers: SAME_ORIGIN,
      }),
      { params: Promise.resolve({ id: bookingId }) }
    );
    expect(ownerApprove.status).toBe(200);

    const bookingId2 = await seedPendingBooking("BYP-PERM-SA", 4);
    mockState.admin = sa;
    const saApprove = await approvePost(
      new Request(`https://bookyourplay.test/api/owner/bookings/${bookingId2}/approve`, {
        method: "POST",
        headers: SAME_ORIGIN,
      }),
      { params: Promise.resolve({ id: bookingId2 }) }
    );
    expect(saApprove.status).toBe(200);
  });

  it("fails closed in frontend resolveCanApproveForVenue and rendered markup", () => {
    // STAFF fails closed on absent, empty, malformed, wrong-venue, or view-only permissions
    expect(
      resolveCanApproveForVenue({ role: "STAFF", venueId, assignedVenues: null })
    ).toBe(false);
    expect(
      resolveCanApproveForVenue({ role: "STAFF", venueId, assignedVenues: undefined })
    ).toBe(false);
    expect(
      resolveCanApproveForVenue({ role: "STAFF", venueId, assignedVenues: [] })
    ).toBe(false);
    expect(
      resolveCanApproveForVenue({
        role: "STAFF",
        venueId,
        assignedVenues: [{ venueId, permissions: "bookings.approve" }],
      })
    ).toBe(false);
    expect(
      resolveCanApproveForVenue({
        role: "STAFF",
        venueId,
        assignedVenues: [{ venueId, permissions: ["bookings.view", "checkin.qr"] }],
      })
    ).toBe(false);
    expect(
      resolveCanApproveForVenue({
        role: "STAFF",
        venueId: otherVenueId,
        assignedVenues: [{ venueId, permissions: ["bookings.approve"] }],
      })
    ).toBe(false);

    // STAFF returns true ONLY when explicitly granted for the selected venue
    expect(
      resolveCanApproveForVenue({
        role: "STAFF",
        venueId,
        assignedVenues: [{ venueId, permissions: ["bookings.view", "bookings.approve"] }],
      })
    ).toBe(true);

    // MANAGER requires explicit permission too
    expect(
      resolveCanApproveForVenue({
        role: "MANAGER",
        venueId,
        assignedVenues: [{ venueId, permissions: ["bookings.view"] }],
      })
    ).toBe(false);
    expect(
      resolveCanApproveForVenue({
        role: "MANAGER",
        venueId,
        assignedVenues: [{ venueId, permissions: ["bookings.approve"] }],
      })
    ).toBe(true);

    // OWNER and SUPER_ADMIN preserve inherent approval visibility
    expect(
      resolveCanApproveForVenue({ role: "OWNER", venueId: "", assignedVenues: null })
    ).toBe(true);
    expect(
      resolveCanApproveForVenue({ role: "SUPER_ADMIN", venueId: "", assignedVenues: null })
    ).toBe(true);

    // Verify rendered HTML hides Approval Inbox for STAFF without permission
    const staffNoPermHtml = renderToStaticMarkup(
      React.createElement(OwnerPortalClient, {
        actorName: "No Perm Staff",
        role: "STAFF",
        initialAssignedVenues: [{ venueId, permissions: ["bookings.view"] }],
      })
    );
    expect(staffNoPermHtml).not.toContain("Approval Inbox");

    // Verify rendered HTML shows Approval Inbox for OWNER
    const ownerHtml = renderToStaticMarkup(
      React.createElement(OwnerPortalClient, {
        actorName: "Owner",
        role: "OWNER",
      })
    );
    expect(ownerHtml).toContain("Approval Inbox");
  });
});
