import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";

process.env.PGLITE_DATA_DIR = "memory://";
process.env.DATABASE_URL = "";

import { getDbRuntime, resetDbRuntimeForTests } from "@/db";
import { adminUsers } from "@/db/schema";
import {
  createOwnerAccount,
  createVenuePackage,
  createVenueResource,
  registerVenue,
  seedMarketplaceDefaults,
} from "@/lib/marketplace/venue-service";
import {
  assertMobileRoleAllowed,
  MANAGER_PERMISSIONS,
  STAFF_PERMISSIONS,
} from "@/lib/marketplace/permissions";
import { parseAndVerifyQrPayload, signBookingQrPayload } from "@/lib/marketplace/qr";
import { GET as getConfig } from "@/app/api/config/route";
import { GET as getVenues } from "@/app/api/venues/route";
import { POST as otpVerifyDisabled } from "@/app/api/auth/otp/verify/route";

interface ContractSnapshot {
  contractVersion: string;
  qrProtocol: { prefix: string; regex: string };
  enums: {
    mobileAllowedRoles: string[];
    roles: string[];
  };
  endpoints: {
    "GET /api/config": {
      requiredKeys: string[];
      nestedRequiredKeys: Record<string, string[]>;
    };
    "GET /api/venues": {
      requiredKeys: string[];
      itemRequiredKeys: string[];
    };
    "POST /api/auth/otp/verify": {
      expectedStatus: number;
      expectedCode: string;
    };
  };
}

describe("Option B — Flutter API Contract Snapshot verification (v1)", () => {
  let contract: ContractSnapshot;

  beforeAll(async () => {
    const raw = fs.readFileSync(
      path.resolve(process.cwd(), "contracts/flutter-api-contract.v1.json"),
      "utf8"
    );
    contract = JSON.parse(raw) as ContractSnapshot;

    const { db } = await getDbRuntime();
    const { cricketSportId } = await seedMarketplaceDefaults(db);

    const [sa] = await db
      .insert(adminUsers)
      .values({
        email: "sa.contract@byp.test",
        name: "SA Contract",
        role: "SUPER_ADMIN",
        passwordHash: "scrypt:test:hash",
      })
      .returning();
    const [oa] = await db
      .insert(adminUsers)
      .values({
        email: "oa.contract@byp.test",
        name: "OA Contract",
        role: "OWNER",
        passwordHash: "scrypt:test:hash",
      })
      .returning();
    const owner = await createOwnerAccount(
      db,
      { id: sa!.id, role: "SUPER_ADMIN" },
      { adminUserId: oa!.id, businessName: "Contract Arena" }
    );
    const venue = await registerVenue(
      db,
      { id: sa!.id, role: "SUPER_ADMIN" },
      {
        ownerId: owner.id,
        slug: "contract-turf",
        name: "Contract Turf",
        city: "Nashik",
        status: "ACTIVE",
      }
    );
    const r = await createVenueResource(
      db,
      { id: oa!.id, role: "OWNER" },
      { venueId: venue.id, sportId: cricketSportId, code: "G1", name: "Ground 1" }
    );
    await createVenuePackage(
      db,
      { id: oa!.id, role: "OWNER" },
      { venueId: venue.id, code: "PKG-1", name: "Ground 1", resourceIds: [r.id] }
    );
  });

  afterAll(async () => {
    await resetDbRuntimeForTests();
  });

  it("matches GET /api/config contract keys and nested objects", async () => {
    const res = await getConfig();
    expect(res.status).toBe(200);
    const data = (await res.json()) as Record<string, unknown>;
    const spec = contract.endpoints["GET /api/config"];

    for (const key of spec.requiredKeys) {
      expect(data).toHaveProperty(key);
    }
    for (const [parent, children] of Object.entries(spec.nestedRequiredKeys)) {
      const obj = data[parent] as Record<string, unknown>;
      expect(obj && typeof obj === "object").toBe(true);
      for (const child of children) {
        expect(obj).toHaveProperty(child);
      }
    }
  });

  it("matches GET /api/venues?includeQuickSlots=true contract shape", async () => {
    const res = await getVenues(
      new Request("https://bookyourplay.test/api/venues?includeQuickSlots=true")
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { items: Array<Record<string, unknown>> };
    const spec = contract.endpoints["GET /api/venues"];

    for (const key of spec.requiredKeys) {
      expect(data).toHaveProperty(key);
    }
    expect(data.items.length).toBeGreaterThan(0);
    for (const key of spec.itemRequiredKeys) {
      expect(data.items[0]).toHaveProperty(key);
    }
    expect(data.items[0]).toHaveProperty("openCountToday");
    expect(data.items[0]).toHaveProperty("quickSlots");
  });

  it("preserves BYT1 QR protocol regex and round-trip signature validation", () => {
    const payload = signBookingQrPayload("BYP-261231-ABCD");
    const regex = new RegExp(contract.qrProtocol.regex);
    expect(regex.test(payload)).toBe(true);
    const verified = parseAndVerifyQrPayload(payload);
    expect(verified).toEqual({ valid: true, bookingCode: "BYP-261231-ABCD" });
  });

  it("keeps mobile role gating & deprecated OTP login contract intact", async () => {
    for (const allowedRole of contract.enums.mobileAllowedRoles) {
      expect(() =>
        assertMobileRoleAllowed(allowedRole as "CUSTOMER" | "STAFF")
      ).not.toThrow();
    }
    for (const role of contract.enums.roles) {
      if (!contract.enums.mobileAllowedRoles.includes(role)) {
        expect(() =>
          assertMobileRoleAllowed(role as "OWNER" | "MANAGER" | "SUPER_ADMIN")
        ).toThrow(/Web Portal/i);
      }
    }

    expect(STAFF_PERMISSIONS).toContain("checkin.qr");
    expect(MANAGER_PERMISSIONS).toContain("bookings.approve");

    const otpRes = await otpVerifyDisabled();
    expect(otpRes.status).toBe(contract.endpoints["POST /api/auth/otp/verify"].expectedStatus);
    expect((await otpRes.json()).code).toBe(
      contract.endpoints["POST /api/auth/otp/verify"].expectedCode
    );
  });
});
