import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  adminUsers,
  grounds,
  owners,
  packageResources,
  packages,
  platformPolicies,
  resources,
  roleAssignments,
  sports,
  turfs,
  venuePricingRules,
  venueSchedules,
  venues,
  type ReservationFeeMode,
} from "@/db/schema";
import { AppError } from "@/lib/http";
import {
  assertOwnerOrSuperAdminForVenue,
  assertSuperAdmin,
  type AdminActor,
} from "./permissions";

export const DEFAULT_PLATFORM_POLICIES: Record<
  string,
  { value: unknown; description: string }
> = {
  brand_name: {
    value: "Bookyourplace",
    description: "Marketplace display brand name",
  },
  short_name: { value: "BYT", description: "Short brand code" },
  mvp_sport: { value: "cricket", description: "Default MVP sport slug" },
  default_approval_deadline_minutes: {
    value: 15,
    description: "Default owner/manager manual approval timeout",
  },
  attendance_reminder_minutes: {
    value: [30, 10],
    description: "Attendance confirmation reminders before start",
  },
  attendance_auto_cancel_minutes: {
    value: 5,
    description: "Auto-cancel window before start if unconfirmed",
  },
  attendance_skip_lead_minutes: {
    value: 60,
    description:
      "Bookings made within this lead time skip attendance reminders (approval still required)",
  },
  default_commission_rate_bps: {
    value: 200,
    description: "2% platform commission on actual collected amount",
  },
  cancelled_commission_rate_bps: {
    value: 0,
    description: "Default 0% commission on cancelled bookings",
  },
  enabled_discovery_filters: {
    value: [
      "price",
      "date",
      "availability",
      "distance",
      "rating",
      "amenities",
      "sports",
      "operatingHours",
    ],
    description: "Discovery filters enabled by Super Admin",
  },
  default_discovery_sort: {
    value: "rating_desc",
    description: "Highest-rated first",
  },
  reservation_fee_min_paise: {
    value: 0,
    description: "Platform minimum allowed reservation fee",
  },
  reservation_fee_max_paise: {
    value: 500_000,
    description: "Platform maximum allowed reservation fee (₹5,000)",
  },
};

export async function seedMarketplaceDefaults(db: AppDb): Promise<{
  cricketSportId: string;
}> {
  let [cricket] = await db.select().from(sports).where(eq(sports.slug, "cricket"));
  if (!cricket) {
    [cricket] = await db
      .insert(sports)
      .values({ slug: "cricket", name: "Cricket", sortOrder: 1 })
      .returning();
  }

  for (const [key, entry] of Object.entries(DEFAULT_PLATFORM_POLICIES)) {
    const [existing] = await db
      .select()
      .from(platformPolicies)
      .where(eq(platformPolicies.key, key));
    if (!existing) {
      await db.insert(platformPolicies).values({
        key,
        value: entry.value,
        description: entry.description,
      });
    }
  }

  return { cricketSportId: cricket!.id };
}

/**
 * Only Super Admin can create Owner records.
 */
export async function createOwnerAccount(
  db: AppDb,
  actor: AdminActor,
  params: {
    adminUserId: string;
    businessName: string;
    legalName?: string;
    commissionRateBps?: number;
  }
) {
  assertSuperAdmin(actor);
  const [admin] = await db
    .select({ id: adminUsers.id })
    .from(adminUsers)
    .where(eq(adminUsers.id, params.adminUserId));

  if (!admin) {
    throw new AppError("Admin user account not found.", 404, "NOT_FOUND");
  }

  const [owner] = await db
    .insert(owners)
    .values({
      adminUserId: params.adminUserId,
      businessName: params.businessName,
      legalName: params.legalName ?? null,
      commissionRateBps: params.commissionRateBps ?? 200,
      cancelledCommissionBps: 0,
      createdBySuperAdminId: actor.id,
    })
    .returning();

  await db.insert(roleAssignments).values({
    adminUserId: params.adminUserId,
    ownerId: owner!.id,
    role: "OWNER",
    permissions: [],
    assignedByAdminId: actor.id,
  });

  return owner!;
}

export async function getVenueReadiness(db: AppDb, venueId: string) {
  const [resCount, pkgCount, schedCount, priceCount] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(resources)
      .where(and(eq(resources.venueId, venueId), eq(resources.isActive, true))),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(packages)
      .where(and(eq(packages.venueId, venueId), eq(packages.isActive, true))),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(venueSchedules)
      .where(and(eq(venueSchedules.venueId, venueId), eq(venueSchedules.isClosed, false))),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(venuePricingRules)
      .where(and(eq(venuePricingRules.venueId, venueId), eq(venuePricingRules.isActive, true))),
  ]);

  const resourceCount = Number(resCount[0]?.count ?? 0);
  const packageCount = Number(pkgCount[0]?.count ?? 0);
  const scheduleCount = Number(schedCount[0]?.count ?? 0);
  const pricingRuleCount = Number(priceCount[0]?.count ?? 0);
  const missing: string[] = [];
  if (resourceCount < 1) missing.push("at least 1 ground/resource");
  if (packageCount < 1) missing.push("at least 1 package");
  if (scheduleCount < 1) missing.push("an operating schedule");
  if (pricingRuleCount < 1) missing.push("at least 1 pricing rule");

  return {
    resourceCount,
    packageCount,
    scheduleCount,
    pricingRuleCount,
    readyToPublish: missing.length === 0,
    missing,
  };
}

/**
 * Only Super Admin can register new Venues.
 */
export async function registerVenue(
  db: AppDb,
  actor: AdminActor,
  params: {
    ownerId: string;
    slug: string;
    name: string;
    description?: string;
    address?: string;
    city?: string;
    locality?: string;
    googleMapsUrl?: string | null;
    lat?: string | null;
    lng?: string | null;
    timezone?: string;
    supportPhone?: string;
    photos?: string[];
    amenities?: string[];
    status?: "ACTIVE" | "PAUSED" | "INACTIVE";
    advanceBookingDays?: number;
    slotStepMinutes?: number;
    minBookingMinutes?: number;
    maxBookingMinutes?: number;
    lateArrivalGraceMinutes?: number;
    reservationFeeMode?: ReservationFeeMode;
    approvalDeadlineMinutes?: number;
  }
) {
  assertSuperAdmin(actor);

  const [owner] = await db
    .select({ id: owners.id })
    .from(owners)
    .where(eq(owners.id, params.ownerId));
  if (!owner) {
    throw new AppError("Owner not found.", 404, "NOT_FOUND");
  }

  const [venue] = await db
    .insert(venues)
    .values({
      ownerId: params.ownerId,
      slug: params.slug,
      name: params.name,
      description: params.description ?? "",
      address: params.address ?? "",
      city: params.city ?? "",
      locality: params.locality ?? "",
      googleMapsUrl: params.googleMapsUrl ?? null,
      lat: params.lat ?? null,
      lng: params.lng ?? null,
      timezone: params.timezone ?? "Asia/Kolkata",
      supportPhone: params.supportPhone ?? "",
      photos: params.photos ?? [],
      amenities: params.amenities ?? [],
      status: params.status ?? "ACTIVE",
      advanceBookingDays: params.advanceBookingDays ?? 7,
      slotStepMinutes: params.slotStepMinutes ?? 30,
      minBookingMinutes: params.minBookingMinutes ?? 60,
      maxBookingMinutes: params.maxBookingMinutes ?? 360,
      lateArrivalGraceMinutes: params.lateArrivalGraceMinutes ?? 15,
      reservationFeeMode: params.reservationFeeMode ?? "OPTIONAL",
      approvalDeadlineMinutes: params.approvalDeadlineMinutes ?? 15,
      createdBySuperAdminId: actor.id,
    })
    .returning();

  return venue!;
}

export async function createVenueResource(
  db: AppDb,
  actor: AdminActor,
  params: {
    venueId: string;
    sportId: string;
    code: string;
    name: string;
    resourceType?: string;
    surfaceType?: string;
    dimensions?: string;
  }
) {
  await assertOwnerOrSuperAdminForVenue(db, actor, params.venueId);

  const [resource] = await db
    .insert(resources)
    .values({
      venueId: params.venueId,
      sportId: params.sportId,
      code: params.code,
      name: params.name,
      resourceType: params.resourceType ?? "GROUND",
      surfaceType: params.surfaceType ?? "",
      dimensions: params.dimensions ?? "",
    })
    .returning();

  return resource!;
}

/**
 * Creates a package mapping 1 or more physical resources (or whole venue).
 * Enforces that ALL mapped resources belong to the SAME venue.
 */
export async function createVenuePackage(
  db: AppDb,
  actor: AdminActor,
  params: {
    venueId: string;
    code: string;
    name: string;
    description?: string;
    isWholeVenue?: boolean;
    bundleMultiplier?: string;
    resourceIds: string[];
  }
) {
  await assertOwnerOrSuperAdminForVenue(db, actor, params.venueId);

  const isWholeVenue = Boolean(params.isWholeVenue);
  const uniqueIds = Array.from(new Set(params.resourceIds));

  if (!isWholeVenue && uniqueIds.length === 0) {
    throw new AppError(
      "A non-whole-venue package must include at least one physical resource.",
      400,
      "VALIDATION_ERROR"
    );
  }

  return db.transaction(async (tx) => {
    if (!isWholeVenue) {
      const matched = await tx
        .select({ id: resources.id, venueId: resources.venueId })
        .from(resources)
        .where(inArray(resources.id, uniqueIds));

      if (matched.length !== uniqueIds.length) {
        throw new AppError("One or more resources do not exist.", 404, "NOT_FOUND");
      }
      if (matched.some((r) => r.venueId !== params.venueId)) {
        throw new AppError(
          "Package cannot reference physical resources from another venue.",
          403,
          "TENANT_ACCESS_DENIED"
        );
      }
    }

    const [pkg] = await tx
      .insert(packages)
      .values({
        venueId: params.venueId,
        code: params.code,
        name: params.name,
        description: params.description ?? "",
        isWholeVenue,
        bundleMultiplier: params.bundleMultiplier ?? "1.00",
      })
      .returning();

    if (!isWholeVenue) {
      await tx.insert(packageResources).values(
        uniqueIds.map((resourceId) => ({
          packageId: pkg!.id,
          resourceId,
        }))
      );
    }

    return pkg!;
  });
}

/**
 * Non-destructive, idempotent backfill mapping existing legacy turfs/grounds
 * into Bookyourplace (BYT) Owner -> Venue -> Resources + Single/Whole-Venue Packages.
 * Never modifies or deletes legacy tables or booking records.
 */
export async function backfillLegacyArenaToMarketplace(
  db: AppDb,
  superAdminActor: AdminActor
): Promise<{
  ownerId: string;
  venuesCreated: number;
  resourcesCreated: number;
  packagesCreated: number;
}> {
  assertSuperAdmin(superAdminActor);
  const { cricketSportId } = await seedMarketplaceDefaults(db);

  let [owner] = await db
    .select()
    .from(owners)
    .where(eq(owners.adminUserId, superAdminActor.id));

  if (!owner) {
    owner = await createOwnerAccount(db, superAdminActor, {
      adminUserId: superAdminActor.id,
      businessName: "Legacy Migrated Arena",
    });
  }

  const legacyTurfs = await db.select().from(turfs).orderBy(asc(turfs.sortOrder));
  let venuesCreated = 0;
  let resourcesCreated = 0;
  let packagesCreated = 0;

  for (const t of legacyTurfs) {
    let [venue] = await db
      .select()
      .from(venues)
      .where(eq(venues.legacyTurfId, t.id));

    if (!venue) {
      [venue] = await db
        .insert(venues)
        .values({
          ownerId: owner.id,
          slug: `legacy-turf-${t.code.toLowerCase()}`,
          name: t.name,
          description: t.description,
          amenities: t.amenities,
          timezone: "Asia/Kolkata",
          legacyTurfId: t.id,
          createdBySuperAdminId: superAdminActor.id,
        })
        .returning();
      venuesCreated += 1;
    }

    const legacyGrounds = await db
      .select()
      .from(grounds)
      .where(eq(grounds.turfId, t.id))
      .orderBy(asc(grounds.sortOrder));

    const venueResourceIds: string[] = [];

    for (const g of legacyGrounds) {
      let [res] = await db
        .select()
        .from(resources)
        .where(eq(resources.legacyGroundId, g.id));

      if (!res) {
        [res] = await db
          .insert(resources)
          .values({
            venueId: venue!.id,
            sportId: cricketSportId,
            code: g.code,
            name: g.name,
            resourceType: "GROUND",
            surfaceType: t.surfaceType,
            dimensions: t.dimensions,
            legacyGroundId: g.id,
            sortOrder: g.sortOrder,
          })
          .returning();
        resourcesCreated += 1;
      }
      venueResourceIds.push(res!.id);

      const singlePkgCode = `SINGLE-${g.code}`;
      const hasSingle = await db
        .select({ id: packages.id })
        .from(packages)
        .where(
          and(eq(packages.venueId, venue!.id), eq(packages.code, singlePkgCode))
        );

      if (hasSingle.length === 0) {
        await createVenuePackage(db, superAdminActor, {
          venueId: venue!.id,
          code: singlePkgCode,
          name: `${g.name} (Single)`,
          resourceIds: [res!.id],
        });
        packagesCreated += 1;
      }
    }

    if (venueResourceIds.length > 1) {
      const wholeCode = `WHOLE-${t.code}`;
      const hasWhole = await db
        .select({ id: packages.id })
        .from(packages)
        .where(
          and(eq(packages.venueId, venue!.id), eq(packages.code, wholeCode))
        );
      if (hasWhole.length === 0) {
        await createVenuePackage(db, superAdminActor, {
          venueId: venue!.id,
          code: wholeCode,
          name: `${t.name} (Whole Venue)`,
          isWholeVenue: true,
          bundleMultiplier: String(t.fullTurfMultiplier ?? "1.90"),
          resourceIds: [],
        });
        packagesCreated += 1;
      }
    }
  }

  return {
    ownerId: owner.id,
    venuesCreated,
    resourcesCreated,
    packagesCreated,
  };
}
