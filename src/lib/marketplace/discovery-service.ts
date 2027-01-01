import { and, asc, desc, eq, gt, gte, inArray, lt, or } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  marketplaceBookings,
  packageResources,
  packages,
  platformPolicies,
  resourceAllocations,
  resources,
  reviews,
  sports,
  venueHolidays,
  venuePricingRules,
  venueSchedules,
  venues,
} from "@/db/schema";
import { env } from "@/lib/env";
import { AppError } from "@/lib/http";
import {
  addCalendarDays,
  formatDateInTimezone,
  getDayOfWeekForDate,
  isWeekendDate,
  venueLocalMinuteToUtc,
} from "./timezone";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
}

export async function getPublicPlatformConfig(db: AppDb) {
  const rows = await db.select().from(platformPolicies);
  const map: Record<string, unknown> = {};
  for (const r of rows) map[r.key] = r.value;

  const rawBrand = String(map.brand_name ?? "BookYourPlay");
  const rawShort = String(map.short_name ?? "BYP");
  const brandName = /^bookyourplace$/i.test(rawBrand.trim())
    ? "BookYourPlay"
    : rawBrand;
  const shortName = /^byt$/i.test(rawShort.trim()) ? "BYP" : rawShort;

  return {
    brandName,
    shortName,
    supportPhone: String(map.support_phone ?? ""),
    defaultTimezone: "Asia/Kolkata",
    mvpSport: String(map.mvp_sport ?? "cricket"),
    legal: {
      privacyPolicyUrl: String(map.privacy_policy_url ?? ""),
      termsUrl: String(map.terms_url ?? ""),
      accountDeletionUrl: String(map.account_deletion_url ?? ""),
    },
    discovery: {
      enabledFilters: Array.isArray(map.enabled_discovery_filters)
        ? map.enabled_discovery_filters
        : [
            "price",
            "date",
            "availability",
            "distance",
            "rating",
            "amenities",
            "sports",
            "operatingHours",
          ],
      defaultSort: String(map.default_discovery_sort ?? "rating_desc"),
    },
    policies: {
      defaultApprovalDeadlineMinutes: Number(
        map.default_approval_deadline_minutes ?? 15
      ),
      attendanceReminderMinutes: Array.isArray(map.attendance_reminder_minutes)
        ? map.attendance_reminder_minutes
        : [30, 10],
      attendanceAutoCancelMinutes: Number(
        map.attendance_auto_cancel_minutes ?? 5
      ),
      attendanceSkipLeadMinutes: Number(map.attendance_skip_lead_minutes ?? 60),
      defaultCancelRefundSchedule: [
        { minHoursBefore: 24, refundPercent: 100 },
        { minHoursBefore: 4, refundPercent: 50 },
        { minHoursBefore: 0, refundPercent: 0 },
      ],
      platformCommissionPercent:
        Number(map.default_commission_rate_bps ?? 200) / 100,
    },
    payments: {
      provider: "CASHFREE" as const,
      cashfreeMockMode: env.isCashfreeMock,
    },
    auth: {
      googleEnabled: env.isGoogleAuthEnabled,
      googleWebClientId: env.GOOGLE_CLIENT_ID,
    },
    minSupportedAndroidVersion: String(map.min_supported_android_version ?? "1.0.0"),
  };
}

export async function findActiveVenueByIdOrSlug(db: AppDb, idOrSlug: string) {
  const [venue] = await db
    .select()
    .from(venues)
    .where(
      and(
        eq(venues.status, "ACTIVE"),
        UUID_REGEX.test(idOrSlug)
          ? or(eq(venues.id, idOrSlug), eq(venues.slug, idOrSlug))
          : eq(venues.slug, idOrSlug)
      )
    );
  if (!venue) {
    throw new AppError("Venue not found.", 404, "NOT_FOUND");
  }
  return venue;
}

/**
 * Public multi-venue discovery query.
 * Default sort: highest-rated first (rating_desc).
 */
export async function searchPublicVenues(
  db: AppDb,
  params: {
    q?: string;
    city?: string;
    locality?: string;
    sport?: string;
    minRating?: number;
    amenities?: string[];
    lat?: number;
    lng?: number;
    sort?: string;
    page?: number;
    limit?: number;
  }
) {
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(50, Math.max(1, params.limit ?? 20));
  const sort = params.sort || "rating_desc";

  const activeVenues = await db
    .select()
    .from(venues)
    .where(eq(venues.status, "ACTIVE"));

  if (activeVenues.length === 0) {
    return { items: [], page, limit, total: 0, sort };
  }

  const venueIds = activeVenues.map((v) => v.id);
  const [allResources, allSports, allRules] = await Promise.all([
    db
      .select()
      .from(resources)
      .where(and(inArray(resources.venueId, venueIds), eq(resources.isActive, true))),
    db.select().from(sports),
    db
      .select()
      .from(venuePricingRules)
      .where(
        and(
          inArray(venuePricingRules.venueId, venueIds),
          eq(venuePricingRules.isActive, true)
        )
      ),
  ]);

  const sportById = new Map(allSports.map((s) => [s.id, s]));

  let enriched = activeVenues.map((v) => {
    const vRes = allResources.filter((r) => r.venueId === v.id);
    const vSports = Array.from(
      new Set(vRes.map((r) => sportById.get(r.sportId)?.slug).filter(Boolean))
    ) as string[];
    const vRules = allRules.filter((r) => r.venueId === v.id);
    const startingPricePaise =
      vRules.length > 0
        ? Math.min(...vRules.map((r) => r.ratePerHourPaise))
        : null;
    const distanceKm =
      params.lat !== undefined &&
      params.lng !== undefined &&
      v.lat !== null &&
      v.lng !== null
        ? haversineKm(params.lat, params.lng, Number(v.lat), Number(v.lng))
        : null;

    return {
      id: v.id,
      slug: v.slug,
      name: v.name,
      description: v.description,
      city: v.city,
      locality: v.locality,
      address: v.address,
      timezone: v.timezone,
      photos: v.photos,
      amenities: v.amenities,
      sports: vSports,
      ratingAvg: Number(v.ratingAvg),
      ratingCount: v.ratingCount,
      startingPricePaise,
      reservationFeeMode: v.reservationFeeMode,
      approvalDeadlineMinutes: v.approvalDeadlineMinutes,
      slotStepMinutes: v.slotStepMinutes,
      distanceKm,
    };
  });

  if (params.city) {
    const cityLc = params.city.trim().toLowerCase();
    enriched = enriched.filter((v) => v.city.toLowerCase().includes(cityLc));
  }
  if (params.locality) {
    const locLc = params.locality.trim().toLowerCase();
    enriched = enriched.filter((v) => v.locality.toLowerCase().includes(locLc));
  }
  if (params.q) {
    const qLc = params.q.trim().toLowerCase();
    enriched = enriched.filter(
      (v) =>
        v.name.toLowerCase().includes(qLc) ||
        v.locality.toLowerCase().includes(qLc) ||
        v.city.toLowerCase().includes(qLc) ||
        v.description.toLowerCase().includes(qLc)
    );
  }
  if (params.sport) {
    const sLc = params.sport.trim().toLowerCase();
    enriched = enriched.filter((v) => v.sports.includes(sLc));
  }
  if (params.minRating !== undefined && Number.isFinite(params.minRating)) {
    enriched = enriched.filter((v) => v.ratingAvg >= params.minRating!);
  }
  if (params.amenities && params.amenities.length > 0) {
    const req = params.amenities.map((a) => a.toLowerCase());
    enriched = enriched.filter((v) => {
      const vAm = v.amenities.map((a) => a.toLowerCase());
      return req.every((a) => vAm.includes(a));
    });
  }

  enriched.sort((a, b) => {
    if (sort === "distance" && a.distanceKm !== null && b.distanceKm !== null) {
      return a.distanceKm - b.distanceKm;
    }
    if (sort === "price_asc") {
      return (a.startingPricePaise ?? Infinity) - (b.startingPricePaise ?? Infinity);
    }
    // Default: highest-rated first
    if (b.ratingAvg !== a.ratingAvg) return b.ratingAvg - a.ratingAvg;
    if (b.ratingCount !== a.ratingCount) return b.ratingCount - a.ratingCount;
    return (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity);
  });

  const total = enriched.length;
  const start = (page - 1) * limit;
  const items = enriched.slice(start, start + limit);

  return { items, page, limit, total, sort };
}

export async function getPublicVenueDetail(db: AppDb, idOrSlug: string) {
  const venue = await findActiveVenueByIdOrSlug(db, idOrSlug);
  const todayLocal = formatDateInTimezone(new Date(), venue.timezone);
  const [vResources, vPackages, vSchedules, vReviews, vHolidays] = await Promise.all([
    db
      .select()
      .from(resources)
      .where(and(eq(resources.venueId, venue.id), eq(resources.isActive, true))),
    db
      .select()
      .from(packages)
      .where(and(eq(packages.venueId, venue.id), eq(packages.isActive, true))),
    db.select().from(venueSchedules).where(eq(venueSchedules.venueId, venue.id)),
    // Project only public fields — never expose customerId or bookingId.
    db
      .select({
        id: reviews.id,
        rating: reviews.rating,
        comment: reviews.comment,
        createdAt: reviews.createdAt,
      })
      .from(reviews)
      .where(eq(reviews.venueId, venue.id))
      .orderBy(desc(reviews.createdAt))
      .limit(10),
    db
      .select({
        id: venueHolidays.id,
        holidayDate: venueHolidays.holidayDate,
        reason: venueHolidays.reason,
        isFullDay: venueHolidays.isFullDay,
        startAt: venueHolidays.startAt,
        endAt: venueHolidays.endAt,
      })
      .from(venueHolidays)
      .where(
        and(
          eq(venueHolidays.venueId, venue.id),
          gte(venueHolidays.holidayDate, todayLocal)
        )
      )
      .orderBy(asc(venueHolidays.holidayDate))
      .limit(20),
  ]);

  const activeResourceIds = new Set(vResources.map((r) => r.id));
  const pkgIds = vPackages.map((p) => p.id);
  const pkgMaps =
    pkgIds.length > 0
      ? await db
          .select()
          .from(packageResources)
          .where(inArray(packageResources.packageId, pkgIds))
      : [];

  // Mirror allocation.ts: non-whole-venue packages are bookable only when they have >= 1
  // mapped resource and every mapped resource is active; whole-venue packages require >= 1 active resource.
  const bookablePackages = vPackages
    .map((p) => {
      const resourceIds = p.isWholeVenue
        ? vResources.map((r) => r.id)
        : pkgMaps.filter((m) => m.packageId === p.id).map((m) => m.resourceId);
      const isBookable = p.isWholeVenue
        ? resourceIds.length > 0
        : resourceIds.length > 0 &&
          resourceIds.every((rid) => activeResourceIds.has(rid));
      return isBookable
        ? {
            id: p.id,
            code: p.code,
            name: p.name,
            description: p.description,
            isWholeVenue: p.isWholeVenue,
            bundleMultiplier: Number(p.bundleMultiplier),
            resourceIds,
          }
        : null;
    })
    .filter((p): p is NonNullable<typeof p> => p !== null);

  return {
    venue: {
      id: venue.id,
      slug: venue.slug,
      name: venue.name,
      description: venue.description,
      address: venue.address,
      city: venue.city,
      locality: venue.locality,
      googleMapsUrl: venue.googleMapsUrl ?? null,
      lat: venue.lat ? Number(venue.lat) : null,
      lng: venue.lng ? Number(venue.lng) : null,
      timezone: venue.timezone,
      supportPhone: venue.supportPhone,
      photos: venue.photos,
      amenities: venue.amenities,
      ratingAvg: Number(venue.ratingAvg),
      ratingCount: venue.ratingCount,
      policies: {
        advanceBookingDays: venue.advanceBookingDays,
        slotStepMinutes: venue.slotStepMinutes,
        minBookingMinutes: venue.minBookingMinutes,
        maxBookingMinutes: venue.maxBookingMinutes,
        lateArrivalGraceMinutes: venue.lateArrivalGraceMinutes,
        approvalDeadlineMinutes: venue.approvalDeadlineMinutes,
        reservationFeeMode: venue.reservationFeeMode,
        reservationFeeConfig: venue.reservationFeeConfig,
        cancelPolicy: venue.cancelPolicyJson,
      },
    },
    resources: vResources,
    packages: bookablePackages,
    schedules: vSchedules,
    holidays: vHolidays,
    recentReviews: vReviews,
  };
}

/**
 * Venue-timezone-aware availability matrix across all active packages.
 * A package slot is unavailable if ANY of its underlying physical resources is allocated.
 */
export async function getVenueAvailability(
  db: AppDb,
  idOrSlug: string,
  businessDate: string,
  now: Date = new Date()
) {
  const venue = await findActiveVenueByIdOrSlug(db, idOrSlug);
  const dow = getDayOfWeekForDate(businessDate);
  const schedRows = await db
    .select()
    .from(venueSchedules)
    .where(eq(venueSchedules.venueId, venue.id));
  const sched =
    schedRows.find((s) => s.dayOfWeek === dow) ??
    schedRows.find((s) => s.dayOfWeek === null) ?? {
      openMinuteOfDay: 300,
      totalOperatingMinutes: 1200,
      isClosed: false,
    };

  const dayStart = venueLocalMinuteToUtc(
    businessDate,
    sched.openMinuteOfDay,
    venue.timezone
  );
  const dayEnd = venueLocalMinuteToUtc(
    businessDate,
    sched.openMinuteOfDay + sched.totalOperatingMinutes,
    venue.timezone
  );

  const [vResources, vPackages, activeAllocs, vRules, dayHolidays] = await Promise.all([
    db
      .select()
      .from(resources)
      .where(and(eq(resources.venueId, venue.id), eq(resources.isActive, true))),
    db
      .select()
      .from(packages)
      .where(and(eq(packages.venueId, venue.id), eq(packages.isActive, true))),
    db
      .select({
        resourceId: resourceAllocations.resourceId,
        startAt: resourceAllocations.startAt,
        endAt: resourceAllocations.endAt,
        bookingStatus: marketplaceBookings.status,
      })
      .from(resourceAllocations)
      .innerJoin(
        marketplaceBookings,
        eq(resourceAllocations.bookingId, marketplaceBookings.id)
      )
      .where(
        and(
          eq(resourceAllocations.venueId, venue.id),
          eq(resourceAllocations.isActive, true),
          lt(resourceAllocations.startAt, dayEnd),
          gt(resourceAllocations.endAt, dayStart)
        )
      ),
    db
      .select()
      .from(venuePricingRules)
      .where(
        and(
          eq(venuePricingRules.venueId, venue.id),
          eq(venuePricingRules.isActive, true)
        )
      ),
    db
      .select({
        holidayDate: venueHolidays.holidayDate,
        reason: venueHolidays.reason,
        isFullDay: venueHolidays.isFullDay,
        startAt: venueHolidays.startAt,
        endAt: venueHolidays.endAt,
      })
      .from(venueHolidays)
      .where(
        and(
          eq(venueHolidays.venueId, venue.id),
          inArray(venueHolidays.holidayDate, [
            businessDate,
            addCalendarDays(businessDate, 1),
          ])
        )
      ),
  ]);

  const fullDayHoliday =
    dayHolidays.find((h) => h.holidayDate === businessDate && h.isFullDay) ??
    null;
  // Partial-day holidays may fall on businessDate or next calendar date (overnight slots)
  const relevantPartialHolidays = dayHolidays.filter(
    (h) =>
      !h.isFullDay &&
      h.startAt &&
      h.endAt &&
      h.startAt.getTime() < dayEnd.getTime() &&
      h.endAt.getTime() > dayStart.getTime()
  );

  const activeResourceIds = new Set(vResources.map((r) => r.id));
  const pkgIds = vPackages.map((p) => p.id);
  const pkgMaps =
    pkgIds.length > 0
      ? await db
          .select()
          .from(packageResources)
          .where(inArray(packageResources.packageId, pkgIds))
      : [];

  const bookablePackages = vPackages.filter((p) => {
    if (p.isWholeVenue) return vResources.length > 0;
    const mapped = pkgMaps
      .filter((m) => m.packageId === p.id)
      .map((m) => m.resourceId);
    return mapped.length > 0 && mapped.every((rid) => activeResourceIds.has(rid));
  });

  const todayLocal = formatDateInTimezone(now, venue.timezone);
  const bookableDates = Array.from(
    { length: venue.advanceBookingDays + 1 },
    (_, i) => addCalendarDays(todayLocal, i)
  );
  const dayType = isWeekendDate(businessDate) ? "WEEKEND" : "WEEKDAY";

  const slotsMeta: Array<{
    offsetMinutes: number;
    startAtIso: string;
    endAtIso: string;
    isPast: boolean;
    startMs: number;
    endMs: number;
  }> = [];
  for (
    let offset = 0;
    offset < sched.totalOperatingMinutes;
    offset += venue.slotStepMinutes
  ) {
    const startAt = venueLocalMinuteToUtc(
      businessDate,
      sched.openMinuteOfDay + offset,
      venue.timezone
    );
    const endAt = venueLocalMinuteToUtc(
      businessDate,
      sched.openMinuteOfDay + offset + venue.slotStepMinutes,
      venue.timezone
    );
    slotsMeta.push({
      offsetMinutes: offset,
      startAtIso: startAt.toISOString(),
      endAtIso: endAt.toISOString(),
      isPast: startAt.getTime() <= now.getTime(),
      startMs: startAt.getTime(),
      endMs: endAt.getTime(),
    });
  }

  const packagesWithAvailability = bookablePackages.map((p) => {
    const resIds = p.isWholeVenue
      ? vResources.map((r) => r.id)
      : pkgMaps.filter((m) => m.packageId === p.id).map((m) => m.resourceId);

    const slotStatuses = slotsMeta.map((s) => {
      if (sched.isClosed || fullDayHoliday) return "BLOCKED" as const;
      const partialHolidayHit = relevantPartialHolidays.some(
        (h) =>
          h.startAt!.getTime() < s.endMs &&
          h.endAt!.getTime() > s.startMs
      );
      if (partialHolidayHit) return "BLOCKED" as const;
      if (s.isPast) return "PAST" as const;
      const hits = activeAllocs.filter(
        (a) =>
          resIds.includes(a.resourceId) &&
          a.startAt.getTime() < s.endMs &&
          a.endAt.getTime() > s.startMs
      );
      if (hits.length === 0) return "AVAILABLE" as const;
      if (hits.some((h) => h.bookingStatus === "PENDING_PAYMENT")) {
        return "PENDING_PAYMENT" as const;
      }
      if (hits.some((h) => h.bookingStatus === "PENDING_APPROVAL")) {
        return "PENDING_APPROVAL" as const;
      }
      return "BOOKED" as const;
    });

    const slotRates = slotsMeta.map((s) => {
      const pkgRule = vRules.find(
        (r) =>
          r.packageId === p.id &&
          r.dayType === dayType &&
          s.offsetMinutes >= r.startMinute &&
          s.offsetMinutes < r.endMinute
      );
      const defaultRule = vRules.find(
        (r) =>
          !r.packageId &&
          !r.resourceId &&
          r.dayType === dayType &&
          s.offsetMinutes >= r.startMinute &&
          s.offsetMinutes < r.endMinute
      );
      const rule = pkgRule ?? defaultRule;
      const baseRatePerHourPaise = rule?.ratePerHourPaise ?? 0;
      const resourceFactor = pkgRule ? 1 : Math.max(1, resIds.length);
      const segmentPaise = Math.round(
        (baseRatePerHourPaise * venue.slotStepMinutes) / 60
      );
      const baseSlotPaise = segmentPaise * resourceFactor;
      const mult = Number(p.bundleMultiplier ?? 1);
      const applyMult =
        Number.isFinite(mult) && mult > 0 && mult !== 1 && resIds.length > 1;
      const effectiveSlotPricePaise = applyMult
        ? Math.round(Math.round(baseSlotPaise * mult) / 100) * 100
        : baseSlotPaise;
      const effectiveRatePerHourPaise =
        venue.slotStepMinutes > 0
          ? Math.round((effectiveSlotPricePaise * 60) / venue.slotStepMinutes)
          : effectiveSlotPricePaise;

      return {
        offsetMinutes: s.offsetMinutes,
        ratePerHourPaise: baseRatePerHourPaise,
        effectiveRatePerHourPaise,
        effectiveSlotPricePaise,
        resourceFactor,
        isPeak: rule?.isPeak ?? false,
      };
    });

    return {
      id: p.id,
      code: p.code,
      name: p.name,
      isWholeVenue: p.isWholeVenue,
      bundleMultiplier: Number(p.bundleMultiplier ?? 1),
      resourceIds: resIds,
      slotStatuses,
      slotRates,
    };
  });

  return {
    venueId: venue.id,
    venueTimezone: venue.timezone,
    businessDate,
    isClosed: sched.isClosed || Boolean(fullDayHoliday),
    holidayReason: fullDayHoliday?.reason ?? null,
    holidays: [
      ...(fullDayHoliday ? [fullDayHoliday] : []),
      ...relevantPartialHolidays,
    ].map((h) => ({
      reason: h.reason,
      isFullDay: h.isFullDay,
      startAtIso: h.startAt ? h.startAt.toISOString() : null,
      endAtIso: h.endAt ? h.endAt.toISOString() : null,
    })),
    bookableDates,
    slotsMeta: slotsMeta.map(({ offsetMinutes, startAtIso, endAtIso, isPast }) => ({
      offsetMinutes,
      startAtIso,
      endAtIso,
      isPast,
    })),
    packages: packagesWithAvailability,
  };
}
