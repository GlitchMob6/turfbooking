import type { AppDb } from "@/db";
import { getVenueAvailability } from "./discovery-service";
import { formatDateInTimezone } from "./timezone";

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
 * Fetches live remaining open hourly slots for today across the provided venues
 * so discovery cards can show real availability and direct 1-tap booking links.
 */
export async function getVenueAvailabilitySummaries(
  db: AppDb,
  venues: Array<{ id: string; slug: string; timezone: string }>,
  now: Date = new Date()
): Promise<Record<string, VenueAvailabilitySummary>> {
  const entries = await Promise.all(
    venues.map(async (venue) => {
      try {
        const businessDate = formatDateInTimezone(now, venue.timezone);
        const avail = await getVenueAvailability(db, venue.slug, businessDate, now);

        // Prefer single-resource packages (exclude whole-venue combos from starting chip count)
        const basePackages = avail.packages.filter((p) => !p.isWholeVenue);
        const candidatePackages =
          basePackages.length > 0 ? basePackages : avail.packages;

        // Deduplicate by startAtIso, keeping the lowest available rate per hour
        const byStart = new Map<string, VenueQuickSlot>();

        for (const pkg of candidatePackages) {
          avail.slotsMeta.forEach((slot, idx) => {
            if (pkg.slotStatuses[idx] !== "AVAILABLE") return;
            const rate = pkg.slotRates[idx]?.ratePerHourPaise ?? 0;
            const isPeak = pkg.slotRates[idx]?.isPeak ?? false;
            const existing = byStart.get(slot.startAtIso);
            if (!existing || rate < existing.ratePerHourPaise) {
              byStart.set(slot.startAtIso, {
                venueId: venue.id,
                venueSlug: venue.slug,
                packageId: pkg.id,
                packageName: pkg.name,
                businessDate: avail.businessDate,
                startAtIso: slot.startAtIso,
                endAtIso: slot.endAtIso,
                ratePerHourPaise: rate,
                isPeak,
                timezone: venue.timezone,
              });
            }
          });
        }

        const allOpen = Array.from(byStart.values()).sort((a, b) =>
          a.startAtIso.localeCompare(b.startAtIso)
        );

        // Surface prime evening slots first (18:00–22:00), otherwise earliest open slots
        const primeOpen = allOpen.filter((s) => {
          const h = getLocalHour(s.startAtIso, venue.timezone);
          return h >= 18 && h <= 22;
        });
        const quickSlots = (primeOpen.length >= 2 ? primeOpen : allOpen).slice(0, 3);

        return [
          venue.id,
          {
            openCountToday: allOpen.length,
            quickSlots,
          } satisfies VenueAvailabilitySummary,
        ] as const;
      } catch {
        return [
          venue.id,
          { openCountToday: 0, quickSlots: [] } satisfies VenueAvailabilitySummary,
        ] as const;
      }
    })
  );

  return Object.fromEntries(entries);
}
