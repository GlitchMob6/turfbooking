"use client";

import { useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  Clock,
  MapPin,
  Search,
  ShieldCheck,
  Star,
  Wallet,
  X,
} from "lucide-react";
import type {
  VenueAvailabilitySummary,
  VenueQuickSlot,
} from "@/lib/marketplace/featured-slots";

export interface DiscoveryVenueItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  city: string;
  locality: string;
  timezone: string;
  photos?: string[];
  amenities: string[];
  sports: string[];
  ratingAvg: number;
  ratingCount: number;
  startingPricePaise: number | null;
  reservationFeeMode: string;
  approvalDeadlineMinutes: number;
}

type SortKey = "rating" | "price_asc";

function formatInr(paise: number): string {
  return `₹${Math.round(paise / 100).toLocaleString("en-IN")}`;
}

function formatClock12(iso: string, tz: string): string {
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: tz,
  })
    .format(new Date(iso))
    .replace(/\s+/g, "")
    .toLowerCase();
}

function formatSlotPill(slot: VenueQuickSlot): string {
  return `${formatClock12(slot.startAtIso, slot.timezone)} to ${formatClock12(slot.endAtIso, slot.timezone)}`;
}

function buildSlotHref(slot: VenueQuickSlot): string {
  const params = new URLSearchParams({
    date: slot.businessDate,
    pkg: slot.packageId,
    slot: slot.startAtIso,
  });
  return `/venues/${slot.venueSlug}?${params.toString()}`;
}

const FEE_COPY: Record<string, string> = {
  NONE: "Pay at ground",
  OPTIONAL: "Optional advance",
  MANDATORY: "Small advance",
};

export function DiscoveryClient({
  initialVenues,
  availabilityByVenue = {},
  defaultCity = "Nashik",
}: {
  initialVenues: DiscoveryVenueItem[];
  availabilityByVenue?: Record<string, VenueAvailabilitySummary>;
  defaultCity?: string;
}) {
  const [query, setQuery] = useState("");
  const [locality, setLocality] = useState("");
  const [amenity, setAmenity] = useState("");
  const [sort, setSort] = useState<SortKey>("rating");

  const activeCity = useMemo(() => {
    const hasDefault = initialVenues.some(
      (v) => v.city.toLowerCase() === defaultCity.toLowerCase()
    );
    if (hasDefault) return defaultCity;
    return initialVenues[0]?.city ?? defaultCity;
  }, [initialVenues, defaultCity]);

  const localities = useMemo(
    () =>
      Array.from(
        new Set(initialVenues.map((v) => v.locality).filter(Boolean))
      ).sort(),
    [initialVenues]
  );

  const amenityOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const v of initialVenues) {
      for (const a of v.amenities) {
        counts.set(a, (counts.get(a) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5)
      .map(([name]) => name);
  }, [initialVenues]);

  const filtered = useMemo(() => {
    const qLc = query.trim().toLowerCase();
    const locLc = locality.trim().toLowerCase();
    const aLc = amenity.trim().toLowerCase();

    return initialVenues
      .filter((v) => {
        if (locLc && v.locality.toLowerCase() !== locLc) return false;
        if (
          qLc &&
          !`${v.name} ${v.locality} ${v.city} ${v.description}`
            .toLowerCase()
            .includes(qLc)
        ) {
          return false;
        }
        if (aLc && !v.amenities.some((am) => am.toLowerCase() === aLc)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sort === "price_asc") {
          return (
            (a.startingPricePaise ?? Infinity) - (b.startingPricePaise ?? Infinity)
          );
        }
        if (b.ratingAvg !== a.ratingAvg) return b.ratingAvg - a.ratingAvg;
        return b.ratingCount - a.ratingCount;
      });
  }, [initialVenues, query, locality, amenity, sort]);

  const hasActiveFilters = Boolean(query.trim() || locality || amenity);

  function clearFilters() {
    setQuery("");
    setLocality("");
    setAmenity("");
  }

  return (
    <main className="mx-auto max-w-7xl px-4 pb-16 pt-6 sm:px-6 lg:px-8">
      {/* Editorial Hero — real turf photograph + flat dark scrim, no gradients */}
      <section className="relative overflow-hidden rounded-2xl bg-[#0F172A] text-white">
        <Image
          src="/venues/nashik-college-road.jpg"
          alt="Floodlit cricket turf in Nashik at dusk"
          fill
          priority
          sizes="(max-width: 1280px) 100vw, 1280px"
          className="object-cover object-center"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[#0B1220]/70"
        />

        <div className="relative px-6 py-12 sm:px-10 sm:py-16 lg:px-12 lg:py-20">
          <div className="max-w-2xl">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-[#A3E635]">
              <MapPin className="h-3.5 w-3.5" />
              {activeCity} · Live hourly slots
            </p>
            <h1 className="mt-3 font-display text-3xl font-extrabold leading-[1.08] tracking-[-0.03em] sm:text-5xl">
              Your pitch is open tonight.
            </h1>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate-200 sm:text-base">
              Pick a ground, grab your hour, and split the bill with your squad.
              No call backs or guesswork — pay directly at the turf.
            </p>

            {/* Clean Search Surface */}
            <div className="mt-7 grid gap-2 rounded-xl bg-white p-2 shadow-lg sm:grid-cols-[1fr_190px_auto]">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={`Search turfs in ${activeCity}...`}
                  aria-label="Search turfs"
                  className="h-11 w-full rounded-lg bg-transparent pl-9 pr-3 text-sm text-[#0F172A] placeholder:text-slate-400 focus:outline-none"
                />
              </div>

              <select
                value={locality}
                onChange={(e) => setLocality(e.target.value)}
                aria-label="Filter by area"
                className="h-11 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm font-medium text-[#0F172A] focus:border-[#0F172A] focus:outline-none"
              >
                <option value="">All areas in {activeCity}</option>
                {localities.map((loc) => (
                  <option key={loc} value={loc}>
                    {loc}
                  </option>
                ))}
              </select>

              <a
                href="#grounds"
                className="inline-flex h-11 items-center justify-center rounded-lg bg-[#A3E635] px-5 text-sm font-bold text-[#0F172A] transition hover:bg-[#84CC16]"
              >
                See slots
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Quiet Filter & Sort Bar */}
      <section
        id="grounds"
        className="mt-8 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4"
      >
        <div className="no-scrollbar flex items-center gap-2 overflow-x-auto">
          {amenityOptions.map((am) => {
            const active = amenity === am;
            return (
              <button
                key={am}
                type="button"
                onClick={() => setAmenity(active ? "" : am)}
                className={`shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${active
                    ? "border-[#0F172A] bg-[#0F172A] text-white"
                    : "border-slate-200 bg-white text-slate-700 hover:border-slate-400"
                  }`}
              >
                {am}
              </button>
            );
          })}
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-semibold text-slate-500 transition hover:text-[#0F172A]"
            >
              <X className="h-3.5 w-3.5" />
              Clear
            </button>
          )}
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs font-medium text-slate-500 tabular-nums">
            {filtered.length} ground{filtered.length === 1 ? "" : "s"}
          </span>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            aria-label="Sort grounds"
            className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-[#0F172A] focus:border-[#0F172A] focus:outline-none"
          >
            <option value="rating">Top rated</option>
            <option value="price_asc">Price: Low to high</option>
          </select>
        </div>
      </section>

      {/* Venue Cards Grid */}
      {filtered.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-slate-200 bg-white px-6 py-16 text-center">
          <h2 className="font-display text-lg font-bold text-[#0F172A]">
            No grounds match your search
          </h2>
          <p className="mt-1.5 text-sm text-slate-500">
            Try another area in {activeCity} or clear your filters to see all open slots.
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="mt-5 rounded-lg bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#1E293B]"
            >
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <section className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((venue) => {
            const coverSrc = venue.photos?.[0] || "/venues/nashik-college-road.jpg";
            const summary = availabilityByVenue[venue.id];
            const openCount = summary?.openCountToday ?? 0;
            const quickSlots = summary?.quickSlots ?? [];
            const splitPerPlayer =
              venue.startingPricePaise !== null
                ? Math.round(venue.startingPricePaise / 12 / 100)
                : null;

            return (
              <article
                key={venue.id}
                className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white transition duration-200 hover:border-slate-300 hover:shadow-[0_14px_36px_-18px_rgba(15,23,42,0.22)]"
              >
                {/* Clean Real Turf Photo */}
                <Link
                  href={`/venues/${venue.slug}`}
                  className="relative block aspect-[16/10] overflow-hidden bg-slate-900"
                >
                  <Image
                    src={coverSrc}
                    alt={`${venue.name} in ${venue.locality}, ${venue.city}`}
                    fill
                    sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                    className="object-cover transition duration-500 group-hover:scale-[1.03]"
                  />
                  {openCount > 0 && (
                    <span className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-md bg-[#0F172A]/90 px-2.5 py-1 text-[11px] font-semibold text-white">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#A3E635]" />
                      {openCount} open today
                    </span>
                  )}
                </Link>

                {/* Card Content */}
                <div className="flex flex-1 flex-col p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link
                        href={`/venues/${venue.slug}`}
                        className="font-display text-[17px] font-extrabold leading-snug tracking-[-0.015em] text-[#0F172A] transition group-hover:text-[#3F6212]"
                      >
                        {venue.name}
                      </Link>
                      <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-500">
                        <MapPin className="h-3 w-3 shrink-0 text-slate-400" />
                        <span className="truncate">
                          {[venue.locality, venue.city].filter(Boolean).join(", ")}
                        </span>
                      </p>
                    </div>

                    {venue.ratingCount > 0 ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-xs font-bold text-[#0F172A] tabular-nums">
                        <Star className="h-3 w-3 fill-[#4D7C0F] text-[#4D7C0F]" />
                        {venue.ratingAvg.toFixed(1)}
                      </span>
                    ) : (
                      <span className="shrink-0 rounded-md bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-600">
                        New
                      </span>
                    )}
                  </div>

                  <p className="mt-2.5 line-clamp-2 text-[13px] leading-relaxed text-slate-600">
                    {venue.description || "Floodlit cricket turf ready for hourly bookings."}
                  </p>

                  {/* Real Bookable Slot Pills */}
                  {quickSlots.length > 0 && (
                    <div className="mt-4">
                      <p className="mb-1.5 text-[11px] font-semibold text-slate-500">
                        Next open slots
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {quickSlots.map((slot) => (
                          <Link
                            key={`${slot.packageId}-${slot.startAtIso}`}
                            href={buildSlotHref(slot)}
                            className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-[#0F172A] tabular-nums transition hover:border-[#0F172A] hover:bg-[#A3E635]"
                          >
                            {formatSlotPill(slot)}
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Footer Price + Action */}
                  <div className="mt-auto pt-5">
                    <div className="flex items-end justify-between border-t border-slate-100 pt-4">
                      <div>
                        <p className="flex items-baseline gap-1 text-[#0F172A] tabular-nums">
                          {venue.startingPricePaise !== null ? (
                            <>
                              <span className="text-base font-extrabold">
                                {formatInr(venue.startingPricePaise)}
                              </span>
                              <span className="text-xs font-medium text-slate-500">
                                /hr
                              </span>
                            </>
                          ) : (
                            <span className="text-sm font-bold">See rates</span>
                          )}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {splitPerPlayer
                            ? `~₹${splitPerPlayer}/player · ${FEE_COPY[venue.reservationFeeMode] ?? "Pay at ground"}`
                            : (FEE_COPY[venue.reservationFeeMode] ?? "Pay at ground")}
                        </p>
                      </div>

                      <Link
                        href={`/venues/${venue.slug}`}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#0F172A] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#1E293B]"
                      >
                        Book
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {/* Quiet Reassurance Strip */}
      <section className="mt-12 grid gap-6 rounded-2xl border border-slate-200 bg-white p-6 sm:grid-cols-3 sm:p-7">
        <div className="flex items-start gap-3">
          <Wallet className="mt-0.5 h-5 w-5 shrink-0 text-[#4D7C0F]" />
          <div>
            <h3 className="font-display text-sm font-bold text-[#0F172A]">
              Pay at the ground
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              No full payment upfront. Any advance you pay online is deducted straight from your final bill.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3">
          <Clock className="mt-0.5 h-5 w-5 shrink-0 text-[#4D7C0F]" />
          <div>
            <h3 className="font-display text-sm font-bold text-[#0F172A]">
              Confirmed in ~15 min
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              The turf manager reviews every request personally so you never show up to a double-booked pitch.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#4D7C0F]" />
          <div>
            <h3 className="font-display text-sm font-bold text-[#0F172A]">
              Full refund if declined
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              If a ground cannot host your slot or misses the window, any advance paid is refunded in full.
            </p>
          </div>
        </div>
      </section>

      <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-6 text-xs text-slate-500">
        <span>© {new Date().getFullYear()} BookYourPlay · {activeCity}</span>
        <div className="flex items-center gap-5">
          <Link href="/bookings" className="transition hover:text-[#0F172A]">
            My Bookings
          </Link>
          <Link href="/portal" className="transition hover:text-[#0F172A]">
            List your ground
          </Link>
        </div>
      </footer>
    </main>
  );
}
