"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  MapPin,
  Search,
  Star,
  Clock,
  ShieldCheck,
  ArrowRight,
  SlidersHorizontal,
} from "lucide-react";

export interface DiscoveryVenueItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  city: string;
  locality: string;
  timezone: string;
  amenities: string[];
  sports: string[];
  ratingAvg: number;
  ratingCount: number;
  startingPricePaise: number | null;
  reservationFeeMode: string;
  approvalDeadlineMinutes: number;
}

function formatInr(paise: number | null): string {
  if (paise === null) return "View packages";
  return `From ₹${(paise / 100).toLocaleString("en-IN")}/hr`;
}

const FEE_BADGE: Record<string, string> = {
  NONE: "Free reservation",
  OPTIONAL: "Optional fee",
  MANDATORY: "Reservation fee",
};

export function DiscoveryClient({
  initialVenues,
}: {
  initialVenues: DiscoveryVenueItem[];
}) {
  const [query, setQuery] = useState("");
  const [city, setCity] = useState("");
  const [amenity, setAmenity] = useState<string>("");

  const cities = useMemo(
    () =>
      Array.from(
        new Set(initialVenues.map((v) => v.city).filter(Boolean))
      ).sort(),
    [initialVenues]
  );

  const filtered = useMemo(() => {
    const qLc = query.trim().toLowerCase();
    const cLc = city.trim().toLowerCase();
    const aLc = amenity.trim().toLowerCase();
    return initialVenues
      .filter((v) => {
        if (cLc && v.city.toLowerCase() !== cLc) return false;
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
        if (b.ratingAvg !== a.ratingAvg) return b.ratingAvg - a.ratingAvg;
        return b.ratingCount - a.ratingCount;
      });
  }, [initialVenues, query, city, amenity]);

  return (
    <main className="mx-auto max-w-7xl px-4 pb-20 pt-6 sm:px-6 lg:px-8">
      {/* Sports-Tech Hero */}
      <section className="relative overflow-hidden rounded-3xl bg-[#0F172A] px-6 py-10 text-white shadow-xl sm:px-10 sm:py-12">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[#A3E635]/15 blur-3xl"
        />
        <div className="relative max-w-2xl">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#A3E635]/15 px-3 py-1 text-xs font-bold text-[#A3E635]">
            <ShieldCheck className="h-3.5 w-3.5" />
            Manual venue approval · Transparent postpaid receipts
          </span>
          <h1 className="mt-4 font-display text-3xl font-extrabold leading-tight tracking-tight sm:text-5xl">
            Book top-rated cricket grounds near you.
          </h1>
          <p className="mt-3 text-sm text-slate-300 sm:text-base">
            Compare independent venues, pick single pitches or combined whole-venue
            packages, and check in effortlessly with a QR pass. Any reservation fee is
            deducted directly from your final bill.
          </p>

          {/* Search & City Selector */}
          <div className="mt-6 grid gap-2.5 sm:grid-cols-[1fr_180px_auto]">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search venue, turf, or locality..."
                className="h-12 w-full rounded-xl border border-slate-700 bg-[#1E293B] pl-10 pr-4 text-sm text-white placeholder:text-slate-400 focus:border-[#A3E635] focus:outline-none"
              />
            </div>
            <select
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="h-12 rounded-xl border border-slate-700 bg-[#1E293B] px-3 text-sm text-white focus:border-[#A3E635] focus:outline-none"
            >
              <option value="">All cities</option>
              {cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setCity("");
                setAmenity("");
              }}
              className="h-12 rounded-xl bg-[#A3E635] px-5 text-sm font-extrabold text-[#0F172A] transition hover:bg-[#84CC16]"
            >
              Reset
            </button>
          </div>
        </div>
      </section>

      {/* Filter Bar */}
      <section className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1">
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#ECFCCB] px-3 py-1.5 text-xs font-bold text-[#3F6212]">
            <Star className="h-3.5 w-3.5 fill-current" /> Highest Rated First
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700">
            <SlidersHorizontal className="h-3 w-3" /> Cricket
          </span>
          {["Floodlights", "Parking", "Washrooms"].map((am) => {
            const active = amenity === am;
            return (
              <button
                key={am}
                type="button"
                onClick={() => setAmenity(active ? "" : am)}
                className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? "border-[#0F172A] bg-[#0F172A] text-[#A3E635]"
                    : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                }`}
              >
                {am}
              </button>
            );
          })}
        </div>
        <p className="text-xs font-semibold text-slate-500">
          {filtered.length} venue{filtered.length === 1 ? "" : "s"} found
        </p>
      </section>

      {/* Venue Grid */}
      {filtered.length === 0 ? (
        <div className="mt-10 rounded-3xl border border-dashed border-slate-300 bg-white p-12 text-center">
          <h2 className="font-display text-xl font-bold text-slate-900">
            No matching venues yet
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            Try clearing your filters, or seed sample venues with{" "}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
              npm run db:seed:marketplace
            </code>
            .
          </p>
        </div>
      ) : (
        <section className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((venue) => (
            <Link
              key={venue.id}
              href={`/venues/${venue.slug}`}
              className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:border-[#84CC16] hover:shadow-md"
            >
              {/* Athletic Placeholder Banner (until real venue photos uploaded) */}
              <div className="relative flex h-36 flex-col justify-between bg-gradient-to-br from-[#0F172A] via-[#1E293B] to-[#365314] p-4 text-white">
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-semibold backdrop-blur">
                    {FEE_BADGE[venue.reservationFeeMode] ?? "Postpaid"}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFCCB] px-2.5 py-1 text-xs font-bold text-[#3F6212]">
                    <Star className="h-3 w-3 fill-current" />
                    {venue.ratingAvg.toFixed(1)} ({venue.ratingCount})
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                  <MapPin className="h-3.5 w-3.5 text-[#A3E635]" />
                  {[venue.locality, venue.city].filter(Boolean).join(", ")}
                </div>
              </div>

              <div className="flex flex-1 flex-col p-5">
                <h2 className="font-display text-lg font-extrabold text-[#0F172A] group-hover:text-[#3F6212]">
                  {venue.name}
                </h2>
                <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-600">
                  {venue.description || "Verified Bookyourplace cricket facility."}
                </p>

                {venue.amenities.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {venue.amenities.slice(0, 4).map((am) => (
                      <span
                        key={am}
                        className="rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700"
                      >
                        {am}
                      </span>
                    ))}
                  </div>
                )}

                <div className="mt-auto flex items-end justify-between border-t border-slate-100 pt-4">
                  <div>
                    <p className="text-sm font-extrabold tabular-nums text-[#0F172A]">
                      {formatInr(venue.startingPricePaise)}
                    </p>
                    <p className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-[#4D7C0F]">
                      <Clock className="h-3 w-3" />
                      Manual approval (~{venue.approvalDeadlineMinutes}m)
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-xl bg-[#84CC16] px-3 py-2 text-xs font-extrabold text-[#0F172A]">
                    View <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                </div>
              </div>
            </Link>
          ))}
        </section>
      )}

      {/* Trust Strip */}
      <section className="mt-12 grid gap-4 rounded-3xl border border-slate-200 bg-white p-6 sm:grid-cols-3">
        {[
          {
            title: "Manual Approval Guarantee",
            body: "No booking is confirmed until the venue owner or manager approves it. Unanswered or rejected requests receive a 100% refund.",
          },
          {
            title: "Postpaid With Fee Deduction",
            body: "Any paid reservation fee is an advance deducted directly from your final bill. Pay the remaining balance after playing.",
          },
          {
            title: "Digital Receipts & Verified Reviews",
            body: "Confirm your receipt or report discrepancies directly to Super Admin. Only completed & paid bookings can submit reviews.",
          },
        ].map((item) => (
          <div key={item.title}>
            <h3 className="font-display text-sm font-extrabold text-[#0F172A]">
              {item.title}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">{item.body}</p>
          </div>
        ))}
      </section>

      <footer className="mt-10 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-6 text-xs text-slate-500">
        <span>© {new Date().getFullYear()} Bookyourplace (BYT)</span>
        <div className="flex gap-4">
          <Link href="/legacy" className="hover:text-[#0F172A]">
            Legacy Single-Arena View
          </Link>
          <Link href="/portal" className="hover:text-[#0F172A]">
            Owner / Manager / Admin Portal
          </Link>
        </div>
      </footer>
    </main>
  );
}
