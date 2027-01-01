import { and, eq, gt, inArray, lt } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  marketplaceBookings,
  packageResources,
  packages,
  resourceAllocations,
  resources,
  venuePricingRules,
  venueSchedules,
} from "@/db/schema";
import {
  formatDateInTimezone,
  getDayOfWeekForDate,
  isWeekendDate,
  venueLocalMinuteToUtc,
} from "./timezone";

export interface VenueQuickSlot {
  venueId: string;
  venueSlug: string;
  packageId: string;
  packageName: string;
  businessDate: string;
  startAtIso: string;
  endAtIso: string;
  ratePerHourPaise: number;
  isPeak: boolean;
  timezone: string;
}

export interface VenueAvailabilitySummary {
  openCountToday: number;
  /** Up to 3 distinct upcoming available hour slots (preferring evening peak hours). */
  quickSlots: VenueQuickSlot[];
}

function getLocalHour(iso: string, timeZone: string): number {
  const formatted = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    hour12: false,
    timeZone,
  }).format(new Date(iso));
  return Number(formatted) % 24;
}

/**
 * Batched availability summaries across all venues in 2 parallel DB passes
 * (eliminates the previous N+1 waterfall of ~7 extra queries per venue).
 */
export async function getVenueAvailabilitySummaries(
  db: AppDb,
  venueList: Array<{
    id: string;
    slug: string;
    timezone: string;
    slotStepMinutes?: number;
  }>,
  now: Date = new Date()
): Promise<Record<string, VenueAvailabilitySummary>> {
  if (venueList.length === 0) return {};

  const venueIds = venueList.map((v) => v.id);

  // Precompute local business date per venue so we fetch allocations across one tight UTC envelope
  const dateByVenue = new Map<string, string>();
  let minUtcMs = now.getTime();
  let maxUtcMs = now.getTime();
  for (const v of venueList) {
    const bd = formatDateInTimezone(now, v.timezone);
    dateByVenue.set(v.id, bd);
    const startGuess = venueLocalMinuteToUtc(bd, 0, v.timezone).getTime();
    const endGuess = venueLocalMinuteToUtc(bd, 1800, v.timezone).getTime(); // covers overnight closing past midnight
    if (startGuess < minUtcMs) minUtcMs = startGuess;
    if (endGuess > maxUtcMs) maxUtcMs = endGuess;
  }

  // Pass 1: Fetch all schedule, resource, package, allocation, and rule rows in parallel
  const [allSchedules, allResources, allPackages, allAllocs, allRules] =
    await Promise.all([
      db
        .select()
        .from(venueSchedules)
        .where(inArray(venueSchedules.venueId, venueIds)),
      db
        .select()
        .from(resources)
        .where(and(inArray(resources.venueId, venueIds), eq(resources.isActive, true))),
      db
        .select()
        .from(packages)
        .where(and(inArray(packages.venueId, venueIds), eq(packages.isActive, true))),
      db
        .select({
          venueId: resourceAllocations.venueId,
          resourceId: resourceAllocations.resourceId,
          startAt: resourceAllocations.startAt,
          endAt: resourceAllocations.endAt,
        })
        .from(resourceAllocations)
        .innerJoin(
          marketplaceBookings,
          eq(resourceAllocations.bookingId, marketplaceBookings.id)
        )
        .where(
          and(
            inArray(resourceAllocations.venueId, venueIds),
            eq(resourceAllocations.isActive, true),
            lt(resourceAllocations.startAt, new Date(maxUtcMs)),
            gt(resourceAllocations.endAt, new Date(minUtcMs))
          )
        ),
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

  // Pass 2: Map non-whole-venue packages to their underlying physical resources
  const pkgIds = allPackages.filter((p) => !p.isWholeVenue).map((p) => p.id);
  const allPkgMaps =
    pkgIds.length > 0
      ? await db
          .select()
          .from(packageResources)
          .where(inArray(packageResources.packageId, pkgIds))
      : [];

  // Group rows by venueId / packageId for O(1) lookup
  const schedulesByVenue = new Map<string, typeof allSchedules>();
  for (const s of allSchedules) {
    const arr = schedulesByVenue.get(s.venueId) ?? [];
    arr.push(s);
    schedulesByVenue.set(s.venueId, arr);
  }
  const resourcesByVenue = new Map<string, typeof allResources>();
  for (const r of allResources) {
    const arr = resourcesByVenue.get(r.venueId) ?? [];
    arr.push(r);
    resourcesByVenue.set(r.venueId, arr);
  }
  const packagesByVenue = new Map<string, typeof allPackages>();
  for (const p of allPackages) {
    const arr = packagesByVenue.get(p.venueId) ?? [];
    arr.push(p);
    packagesByVenue.set(p.venueId, arr);
  }
  const allocsByVenue = new Map<string, typeof allAllocs>();
  for (const a of allAllocs) {
    const arr = allocsByVenue.get(a.venueId) ?? [];
    arr.push(a);
    allocsByVenue.set(a.venueId, arr);
  }
  const rulesByVenue = new Map<string, typeof allRules>();
  for (const r of allRules) {
    const arr = rulesByVenue.get(r.venueId) ?? [];
    arr.push(r);
    rulesByVenue.set(r.venueId, arr);
  }
  const resIdsByPkg = new Map<string, string[]>();
  for (const m of allPkgMaps) {
    const arr = resIdsByPkg.get(m.packageId) ?? [];
    arr.push(m.resourceId);
    resIdsByPkg.set(m.packageId, arr);
  }

  const out: Record<string, VenueAvailabilitySummary> = {};
  const nowMs = now.getTime();

  for (const venue of venueList) {
    const businessDate = dateByVenue.get(venue.id)!;
    const dow = getDayOfWeekForDate(businessDate);
    const vScheds = schedulesByVenue.get(venue.id) ?? [];
    const sched =
      vScheds.find((s) => s.dayOfWeek === dow) ??
      vScheds.find((s) => s.dayOfWeek === null) ?? {
        openMinuteOfDay: 300,
        totalOperatingMinutes: 1200,
        isClosed: false,
      };

    if (sched.isClosed) {
      out[venue.id] = { openCountToday: 0, quickSlots: [] };
      continue;
    }

    const vResources = resourcesByVenue.get(venue.id) ?? [];
    const vPackages = packagesByVenue.get(venue.id) ?? [];
    const vAllocs = allocsByVenue.get(venue.id) ?? [];
    const vRules = rulesByVenue.get(venue.id) ?? [];
    const stepMinutes = venue.slotStepMinutes && venue.slotStepMinutes > 0
      ? venue.slotStepMinutes
      : 60;
    const dayType = isWeekendDate(businessDate) ? "WEEKEND" : "WEEKDAY";

    // Build slot windows once per venue
    const slots: Array<{
      offsetMinutes: number;
      startAtIso: string;
      endAtIso: string;
      startMs: number;
      endMs: number;
    }> = [];
    for (let offset = 0; offset < sched.totalOperatingMinutes; offset += stepMinutes) {
      const startAt = venueLocalMinuteToUtc(
        businessDate,
        sched.openMinuteOfDay + offset,
        venue.timezone
      );
      if (startAt.getTime() <= nowMs) continue;
      const endAt = venueLocalMinuteToUtc(
        businessDate,
        sched.openMinuteOfDay + offset + stepMinutes,
        venue.timezone
      );
      slots.push({
        offsetMinutes: offset,
        startAtIso: startAt.toISOString(),
        endAtIso: endAt.toISOString(),
        startMs: startAt.getTime(),
        endMs: endAt.getTime(),
      });
    }

    const activeResIds = new Set(vResources.map((r) => r.id));
    const bookablePackages = vPackages.filter((p) => {
      if (p.isWholeVenue) return vResources.length > 0;
      const mapped = resIdsByPkg.get(p.id) ?? [];
      return mapped.length > 0 && mapped.every((rid) => activeResIds.has(rid));
    });
    const basePackages = bookablePackages.filter((p) => !p.isWholeVenue);
    const candidatePackages = basePackages.length > 0 ? basePackages : bookablePackages;
    const byStart = new Map<string, VenueQuickSlot>();

    for (const pkg of candidatePackages) {
      const resIds = pkg.isWholeVenue
        ? vResources.map((r) => r.id)
        : (resIdsByPkg.get(pkg.id) ?? []);
      const resSet = new Set(resIds);

      for (const s of slots) {
        const busy = vAllocs.some(
          (a) =>
            resSet.has(a.resourceId) &&
            a.startAt.getTime() < s.endMs &&
            a.endAt.getTime() > s.startMs
        );
        if (busy) continue;

        const pkgRule = vRules.find(
          (r) =>
            r.packageId === pkg.id &&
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
        const baseRate = rule?.ratePerHourPaise ?? 0;
        const resourceFactor = pkgRule ? 1 : Math.max(1, resIds.length);
        const mult = Number(pkg.bundleMultiplier ?? 1);
        const applyMult =
          Number.isFinite(mult) && mult > 0 && mult !== 1 && resIds.length > 1;
        const rawRate = baseRate * resourceFactor;
        const rate = applyMult
          ? Math.round(Math.round(rawRate * mult) / 100) * 100
          : rawRate;
        const isPeak = rule?.isPeak ?? false;

        const existing = byStart.get(s.startAtIso);
        if (!existing || rate < existing.ratePerHourPaise) {
          byStart.set(s.startAtIso, {
            venueId: venue.id,
            venueSlug: venue.slug,
            packageId: pkg.id,
            packageName: pkg.name,
            businessDate,
            startAtIso: s.startAtIso,
            endAtIso: s.endAtIso,
            ratePerHourPaise: rate,
            isPeak,
            timezone: venue.timezone,
          });
        }
      }
    }

    const allOpen = Array.from(byStart.values()).sort((a, b) =>
      a.startAtIso.localeCompare(b.startAtIso)
    );
    const primeOpen = allOpen.filter((s) => {
      const h = getLocalHour(s.startAtIso, venue.timezone);
      return h >= 18 && h <= 22;
    });

    out[venue.id] = {
      openCountToday: allOpen.length,
      quickSlots: (primeOpen.length >= 2 ? primeOpen : allOpen).slice(0, 3),
    };
  }

  return out;
}
