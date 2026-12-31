import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { eq } from "drizzle-orm";

process.env.PGLITE_DATA_DIR = "memory://";
process.env.DATABASE_URL = "";

const mockState = vi.hoisted(() => ({
  currentAdmin: null as null | {
    id: string;
    email: string;
    name: string;
    role: "SUPER_ADMIN" | "OWNER" | "MANAGER" | "STAFF";
    sessionId: string;
  },
  currentUser: null as null | {
    id: string;
    phoneE164: string | null;
    email: string | null;
    avatarUrl: string | null;
    username: string | null;
  },
}));

vi.mock("@/lib/admin-auth", () => ({
  getCurrentAdmin: async () => mockState.currentAdmin,
}));

vi.mock("@/lib/auth", () => ({
  getCurrentUser: async () => mockState.currentUser,
}));

import { getDbRuntime, resetDbRuntimeForTests } from "@/db";
import { adminUsers, roleAssignments, users } from "@/db/schema";
import { assertSameOrigin } from "@/lib/http";
import {
  requireAdminActorAuth,
  requireCustomerAuth,
} from "@/lib/marketplace/auth-guard";
import { signAccessJwt } from "@/lib/marketplace/jwt";
import {
  createOwnerAccount,
  registerVenue,
  seedMarketplaceDefaults,
} from "@/lib/marketplace/venue-service";
import {
  GET as getVenueTeam,
  POST as postVenueTeam,
} from "@/app/api/owner/venues/[id]/team/route";
import { PATCH as patchProfile } from "@/app/api/auth/profile/route";

const SAME_ORIGIN_HEADERS = {
  "content-type": "application/json",
  origin: "https://bookyourplay.test",
  host: "bookyourplay.test",
};

describe("Phase 0.5 security containment — team hijack & auth-layer CSRF", () => {
  const superAdmin = {
    id: "",
    email: "sa.sec@byp.test",
    name: "Super Admin",
    role: "SUPER_ADMIN" as const,
    sessionId: "sess-sa",
  };
  const ownerAUser = {
    id: "",
    email: "owner.a.sec@byp.test",
    name: "Owner A",
    role: "OWNER" as const,
    sessionId: "sess-oa",
  };
  const managerA1User = {
    id: "",
    email: "mgr.a1.sec@byp.test",
    name: "Manager A1",
    role: "MANAGER" as const,
    sessionId: "sess-ma1",
  };
  const staffA1User = {
    id: "",
    email: "staff.a1.sec@byp.test",
    name: "Staff A1",
    role: "STAFF" as const,
    sessionId: "sess-sta1",
  };
  const staffB1User = {
    id: "",
    email: "staff.b1.sec@byp.test",
    name: "Staff B1",
    role: "STAFF" as const,
    sessionId: "sess-stb1",
  };
  let ownerAId = "";
  let ownerBId = "";
  let venueA1Id = "";
  let venueA2Id = "";
  let venueB1Id = "";
  let customer1Id = "";
  let customer2Id = "";
  let staffA1Bearer = "";
  let customer1Bearer = "";

  beforeAll(async () => {
    const { db } = await getDbRuntime();
    await seedMarketplaceDefaults(db);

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

    superAdmin.id = await makeAdmin(superAdmin.email, superAdmin.name, "SUPER_ADMIN");
    ownerAUser.id = await makeAdmin(ownerAUser.email, ownerAUser.name, "OWNER");
    const ownerBUserId = await makeAdmin("owner.b.sec@byp.test", "Owner B", "OWNER");
    managerA1User.id = await makeAdmin(managerA1User.email, managerA1User.name, "MANAGER");
    staffA1User.id = await makeAdmin(staffA1User.email, staffA1User.name, "STAFF");
    staffB1User.id = await makeAdmin(staffB1User.email, staffB1User.name, "STAFF");

    const saActor = { id: superAdmin.id, role: "SUPER_ADMIN" as const };
    const ownerA = await createOwnerAccount(db, saActor, {
      adminUserId: ownerAUser.id,
      businessName: "Owner A Arena",
    });
    const ownerB = await createOwnerAccount(db, saActor, {
      adminUserId: ownerBUserId,
      businessName: "Owner B Arena",
    });
    ownerAId = ownerA.id;
    ownerBId = ownerB.id;

    const vA1 = await registerVenue(db, saActor, {
      ownerId: ownerAId,
      slug: "sec-venue-a1",
      name: "Venue A1",
      city: "Nashik",
    });
    const vA2 = await registerVenue(db, saActor, {
      ownerId: ownerAId,
      slug: "sec-venue-a2",
      name: "Venue A2",
      city: "Nashik",
    });
    const vB1 = await registerVenue(db, saActor, {
      ownerId: ownerBId,
      slug: "sec-venue-b1",
      name: "Venue B1",
      city: "Pune",
    });
    venueA1Id = vA1.id;
    venueA2Id = vA2.id;
    venueB1Id = vB1.id;

    // Manager A1 has explicit staff.manage permission (still must NOT be allowed to POST /team)
    await db.insert(roleAssignments).values({
      adminUserId: managerA1User.id,
      ownerId: ownerAId,
      venueId: venueA1Id,
      role: "MANAGER",
      permissions: ["bookings.view", "staff.manage"],
    });
    await db.insert(roleAssignments).values({
      adminUserId: staffA1User.id,
      ownerId: ownerAId,
      venueId: venueA1Id,
      role: "STAFF",
      permissions: ["bookings.view", "checkin.qr"],
    });
    await db.insert(roleAssignments).values({
      adminUserId: staffB1User.id,
      ownerId: ownerBId,
      venueId: venueB1Id,
      role: "STAFF",
      permissions: ["bookings.view", "checkin.qr"],
    });

    const [c1] = await db
      .insert(users)
      .values({ email: "c1.sec@byp.test", username: "Customer One" })
      .returning();
    const [c2] = await db
      .insert(users)
      .values({ email: "c2.sec@byp.test", username: "Customer Two" })
      .returning();
    customer1Id = c1!.id;
    customer2Id = c2!.id;

    staffA1Bearer = (
      await signAccessJwt({
        subjectId: staffA1User.id,
        role: "STAFF",
        familyId: "fam-staff-a1",
      })
    ).token;
    customer1Bearer = (
      await signAccessJwt({
        subjectId: customer1Id,
        role: "CUSTOMER",
        familyId: "fam-cust-1",
      })
    ).token;
  });

  afterAll(async () => {
    mockState.currentAdmin = null;
    mockState.currentUser = null;
    await resetDbRuntimeForTests();
  });

  describe("POST /api/owner/venues/[id]/team centralization & anti-escalation", () => {
    it("blocks OWNER from creating new accounts with password or binding existing emails", async () => {
      const { db } = await getDbRuntime();
      mockState.currentAdmin = ownerAUser;

      const createRes = await postVenueTeam(
        new Request(`https://bookyourplay.test/api/owner/venues/${venueA1Id}/team`, {
          method: "POST",
          headers: SAME_ORIGIN_HEADERS,
          body: JSON.stringify({
            email: "rogue.owner.created@byp.test",
            name: "Rogue Staff",
            password: "VeryStrongPassword123!",
            role: "STAFF",
            permissions: ["bookings.view"],
          }),
        }),
        { params: Promise.resolve({ id: venueA1Id }) }
      );
      expect(createRes.status).toBe(403);
      expect(
        await db
          .select()
          .from(adminUsers)
          .where(eq(adminUsers.email, "rogue.owner.created@byp.test"))
      ).toHaveLength(0);

      // OWNER attempting to bind SUPER_ADMIN
      const bindSaRes = await postVenueTeam(
        new Request(`https://bookyourplay.test/api/owner/venues/${venueA1Id}/team`, {
          method: "POST",
          headers: SAME_ORIGIN_HEADERS,
          body: JSON.stringify({
            email: superAdmin.email,
            role: "MANAGER",
            permissions: ["staff.manage"],
          }),
        }),
        { params: Promise.resolve({ id: venueA1Id }) }
      );
      expect(bindSaRes.status).toBe(403);

      // OWNER attempting to bind Owner B's staff
      const bindCrossRes = await postVenueTeam(
        new Request(`https://bookyourplay.test/api/owner/venues/${venueA1Id}/team`, {
          method: "POST",
          headers: SAME_ORIGIN_HEADERS,
          body: JSON.stringify({
            email: staffB1User.email,
            role: "STAFF",
            permissions: ["bookings.view"],
          }),
        }),
        { params: Promise.resolve({ id: venueA1Id }) }
      );
      expect(bindCrossRes.status).toBe(403);
    });

    it("blocks MANAGER (even with staff.manage) and STAFF from POST /team", async () => {
      mockState.currentAdmin = managerA1User;
      const mgrRes = await postVenueTeam(
        new Request(`https://bookyourplay.test/api/owner/venues/${venueA1Id}/team`, {
          method: "POST",
          headers: SAME_ORIGIN_HEADERS,
          body: JSON.stringify({
            email: staffA1User.email,
            role: "STAFF",
            permissions: ["bookings.view"],
          }),
        }),
        { params: Promise.resolve({ id: venueA1Id }) }
      );
      expect(mgrRes.status).toBe(403);

      mockState.currentAdmin = staffA1User;
      const staffRes = await postVenueTeam(
        new Request(`https://bookyourplay.test/api/owner/venues/${venueA1Id}/team`, {
          method: "POST",
          headers: SAME_ORIGIN_HEADERS,
          body: JSON.stringify({
            email: staffA1User.email,
            role: "STAFF",
            permissions: ["bookings.view"],
          }),
        }),
        { params: Promise.resolve({ id: venueA1Id }) }
      );
      expect(staffRes.status).toBe(403);
    });

    it("forbids even SUPER_ADMIN from creating accounts on /team or binding SUPER_ADMIN / OWNER / cross-owner accounts", async () => {
      const { db } = await getDbRuntime();
      mockState.currentAdmin = superAdmin;

      // Unprovisioned account (with password smuggled in payload) -> 404, no DB insert
      const unprovisioned = await postVenueTeam(
        new Request(`https://bookyourplay.test/api/owner/venues/${venueA1Id}/team`, {
          method: "POST",
          headers: SAME_ORIGIN_HEADERS,
          body: JSON.stringify({
            email: "new.never.created@byp.test",
            name: "Should Not Exist",
            password: "VeryStrongPassword123!",
            role: "STAFF",
            permissions: ["bookings.view"],
          }),
        }),
        { params: Promise.resolve({ id: venueA1Id }) }
      );
      expect(unprovisioned.status).toBe(404);
      expect(
        await db
          .select()
          .from(adminUsers)
          .where(eq(adminUsers.email, "new.never.created@byp.test"))
      ).toHaveLength(0);

      // Binding SUPER_ADMIN -> 403 FORBIDDEN_ROLE_BINDING
      const bindSa = await postVenueTeam(
        new Request(`https://bookyourplay.test/api/owner/venues/${venueA1Id}/team`, {
          method: "POST",
          headers: SAME_ORIGIN_HEADERS,
          body: JSON.stringify({
            email: superAdmin.email,
            role: "MANAGER",
            permissions: [],
          }),
        }),
        { params: Promise.resolve({ id: venueA1Id }) }
      );
      expect(bindSa.status).toBe(403);
      expect((await bindSa.json()).code).toBe("FORBIDDEN_ROLE_BINDING");

      // Binding OWNER -> 403 FORBIDDEN_ROLE_BINDING
      const bindOwner = await postVenueTeam(
        new Request(`https://bookyourplay.test/api/owner/venues/${venueA1Id}/team`, {
          method: "POST",
          headers: SAME_ORIGIN_HEADERS,
          body: JSON.stringify({
            email: ownerAUser.email,
            role: "MANAGER",
            permissions: [],
          }),
        }),
        { params: Promise.resolve({ id: venueA1Id }) }
      );
      expect(bindOwner.status).toBe(403);
      expect((await bindOwner.json()).code).toBe("FORBIDDEN_ROLE_BINDING");

      // Cross-owner bind (Staff B1 into Venue A1) -> 403 CROSS_OWNER_BINDING
      const crossBind = await postVenueTeam(
        new Request(`https://bookyourplay.test/api/owner/venues/${venueA1Id}/team`, {
          method: "POST",
          headers: SAME_ORIGIN_HEADERS,
          body: JSON.stringify({
            email: staffB1User.email,
            role: "STAFF",
            permissions: ["bookings.view"],
          }),
        }),
        { params: Promise.resolve({ id: venueA1Id }) }
      );
      expect(crossBind.status).toBe(403);
      expect((await crossBind.json()).code).toBe("CROSS_OWNER_BINDING");

      // Role mismatch (Staff A1 bound as MANAGER) -> 409 ROLE_MISMATCH
      const mismatch = await postVenueTeam(
        new Request(`https://bookyourplay.test/api/owner/venues/${venueA2Id}/team`, {
          method: "POST",
          headers: SAME_ORIGIN_HEADERS,
          body: JSON.stringify({
            email: staffA1User.email,
            role: "MANAGER",
            permissions: [],
          }),
        }),
        { params: Promise.resolve({ id: venueA2Id }) }
      );
      expect(mismatch.status).toBe(409);
      expect((await mismatch.json()).code).toBe("ROLE_MISMATCH");

      // Valid multi-venue assignment under SAME owner -> 201
      const validBind = await postVenueTeam(
        new Request(`https://bookyourplay.test/api/owner/venues/${venueA2Id}/team`, {
          method: "POST",
          headers: SAME_ORIGIN_HEADERS,
          body: JSON.stringify({
            email: staffA1User.email,
            role: "STAFF",
            permissions: ["bookings.view", "checkin.qr"],
          }),
        }),
        { params: Promise.resolve({ id: venueA2Id }) }
      );
      expect(validBind.status).toBe(201);
    });

    it("keeps GET /api/owner/venues/[id]/team read-only for the owning OWNER", async () => {
      mockState.currentAdmin = ownerAUser;
      const res = await getVenueTeam(
        new Request(`https://bookyourplay.test/api/owner/venues/${venueA1Id}/team`, {
          method: "GET",
        }),
        { params: Promise.resolve({ id: venueA1Id }) }
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(Array.isArray(body.items)).toBe(true);
      expect(body.items.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe("Auth-layer CSRF / Same-Origin protection", () => {
    it("strictly validates assertSameOrigin for missing, null, invalid, and cross-origin headers", () => {
      expect(() =>
        assertSameOrigin(
          new Request("https://bookyourplay.test/x", {
            method: "POST",
            headers: { origin: "https://bookyourplay.test", host: "bookyourplay.test" },
          })
        )
      ).not.toThrow();

      expect(() =>
        assertSameOrigin(
          new Request("https://bookyourplay.test/x", {
            method: "POST",
            headers: { "sec-fetch-site": "same-origin", host: "bookyourplay.test" },
          })
        )
      ).not.toThrow();

      const badHeaderSets: Array<Record<string, string>> = [
        { host: "bookyourplay.test" }, // missing Origin
        { origin: "https://evil.example", host: "bookyourplay.test" }, // cross-origin
        { origin: "null", host: "bookyourplay.test" }, // sandboxed/null origin
        { origin: "javascript:alert(1)", host: "bookyourplay.test" }, // bad protocol
        { "sec-fetch-site": "cross-site", host: "bookyourplay.test" },
      ];
      for (const headers of badHeaderSets) {
        expect(() =>
          assertSameOrigin(
            new Request("https://bookyourplay.test/x", { method: "POST", headers })
          )
        ).toThrow(/origin|Cross-origin/i);
      }
    });

    it("enforces cookie-only CSRF and never bypasses CSRF on invalid Bearer (admin auth)", async () => {
      const { db } = await getDbRuntime();
      mockState.currentAdmin = superAdmin;

      // 1) Cookie-only same-origin -> allowed
      const sameOrigin = await requireAdminActorAuth(
        new Request("https://bookyourplay.test/api/admin/venues", {
          method: "POST",
          headers: SAME_ORIGIN_HEADERS,
        }),
        db
      );
      expect(sameOrigin.authMode).toBe("COOKIE");
      expect(sameOrigin.id).toBe(superAdmin.id);

      // 2) Cookie-only cross-origin -> 403 CSRF_BLOCKED
      await expect(
        requireAdminActorAuth(
          new Request("https://bookyourplay.test/api/admin/venues", {
            method: "POST",
            headers: { origin: "https://evil.example", host: "bookyourplay.test" },
          }),
          db
        )
      ).rejects.toMatchObject({ status: 403, code: "CSRF_BLOCKED" });

      // 3) Cookie-only missing Origin -> 403 CSRF_BLOCKED
      await expect(
        requireAdminActorAuth(
          new Request("https://bookyourplay.test/api/admin/venues", {
            method: "POST",
            headers: { host: "bookyourplay.test" },
          }),
          db
        )
      ).rejects.toMatchObject({ status: 403, code: "CSRF_BLOCKED" });

      // 4) Valid Bearer JWT with NO Origin -> allowed (legitimate Flutter mobile flow)
      mockState.currentAdmin = null;
      const bearerOnly = await requireAdminActorAuth(
        new Request("https://bookyourplay.test/api/staff/bookings/lookup", {
          method: "POST",
          headers: { authorization: `Bearer ${staffA1Bearer}` },
        }),
        db
      );
      expect(bearerOnly.authMode).toBe("BEARER");
      expect(bearerOnly.id).toBe(staffA1User.id);

      // 5) Invalid Bearer + valid cookie -> 401 (NEVER falls back to cookie, never bypasses CSRF)
      mockState.currentAdmin = superAdmin;
      await expect(
        requireAdminActorAuth(
          new Request("https://bookyourplay.test/api/admin/venues", {
            method: "POST",
            headers: {
              ...SAME_ORIGIN_HEADERS,
              authorization: "Bearer invalid.jwt.token",
            },
          }),
          db
        )
      ).rejects.toMatchObject({ status: 401 });

      // 6) Malformed Authorization header + valid cookie -> 401
      await expect(
        requireAdminActorAuth(
          new Request("https://bookyourplay.test/api/admin/venues", {
            method: "POST",
            headers: {
              ...SAME_ORIGIN_HEADERS,
              authorization: "Basic dXNlcjpwYXNz",
            },
          }),
          db
        )
      ).rejects.toMatchObject({ status: 401 });

      // 7) Mixed valid Bearer (STAFF A1) + valid cookie (SUPER_ADMIN) with NO Origin -> uses BEARER principal strictly
      const mixed = await requireAdminActorAuth(
        new Request("https://bookyourplay.test/api/staff/bookings/lookup", {
          method: "POST",
          headers: { authorization: `Bearer ${staffA1Bearer}` },
        }),
        db
      );
      expect(mixed.authMode).toBe("BEARER");
      expect(mixed.id).toBe(staffA1User.id);
      expect(mixed.role).toBe("STAFF");

      // 8) Safe GET with cookie and no Origin -> allowed
      const safeGet = await requireAdminActorAuth(
        new Request("https://bookyourplay.test/api/admin/venues", {
          method: "GET",
          headers: { host: "bookyourplay.test" },
        }),
        db
      );
      expect(safeGet.authMode).toBe("COOKIE");
    });

    it("enforces cookie-only CSRF and Bearer precedence on customer auth & profile route", async () => {
      const { db } = await getDbRuntime();
      mockState.currentUser = {
        id: customer2Id,
        phoneE164: null,
        email: "c2.sec@byp.test",
        avatarUrl: null,
        username: "Customer Two",
      };

      // Cookie-only cross-origin -> 403
      const crossOriginRes = await patchProfile(
        new Request("https://bookyourplay.test/api/auth/profile", {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            origin: "https://evil.example",
            host: "bookyourplay.test",
          },
          body: JSON.stringify({ username: "Hacked" }),
        })
      );
      expect(crossOriginRes.status).toBe(403);
      expect((await crossOriginRes.json()).code).toBe("CSRF_BLOCKED");

      // Cookie-only missing Origin -> 403
      const missingOriginRes = await patchProfile(
        new Request("https://bookyourplay.test/api/auth/profile", {
          method: "PATCH",
          headers: { "content-type": "application/json", host: "bookyourplay.test" },
          body: JSON.stringify({ username: "Hacked" }),
        })
      );
      expect(missingOriginRes.status).toBe(403);

      // Invalid Bearer + valid cookie -> 401
      const invalidBearerRes = await patchProfile(
        new Request("https://bookyourplay.test/api/auth/profile", {
          method: "PATCH",
          headers: {
            ...SAME_ORIGIN_HEADERS,
            authorization: "Bearer tampered.token.value",
          },
          body: JSON.stringify({ username: "Hacked" }),
        })
      );
      expect(invalidBearerRes.status).toBe(401);

      // Valid Bearer (Customer 1) + valid cookie (Customer 2) without Origin -> updates Customer 1 ONLY
      const mixedRes = await patchProfile(
        new Request("https://bookyourplay.test/api/auth/profile", {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${customer1Bearer}`,
          },
          body: JSON.stringify({ username: "UpdatedC1" }),
        })
      );
      expect(mixedRes.status).toBe(200);
      expect((await mixedRes.json()).user.id).toBe(customer1Id);

      // Verify Customer 2 remained untouched
      const [c2After] = await db
        .select({ username: users.username })
        .from(users)
        .where(eq(users.id, customer2Id));
      expect(c2After!.username).toBe("Customer Two");

      // Direct auth-guard check: valid Bearer no Origin -> authMode BEARER
      const auth = await requireCustomerAuth(
        new Request("https://bookyourplay.test/api/marketplace/bookings", {
          method: "POST",
          headers: { authorization: `Bearer ${customer1Bearer}` },
        }),
        db
      );
      expect(auth.authMode).toBe("BEARER");
      expect(auth.id).toBe(customer1Id);
    });
  });
});
