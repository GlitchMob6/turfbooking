"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  MapPin,
  Minus,
  Phone,
  Plus,
  RefreshCw,
  Star,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { MobileLoginModal, type ClientUser } from "@/components/auth/MobileLoginModal";

interface PackageItem {
  id: string;
  code: string;
  name: string;
  description: string;
  isWholeVenue: boolean;
  bundleMultiplier: number;
  resourceIds: string[];
}

interface ReviewItem {
  id: string;
  rating: number;
  comment: string;
  createdAt: string | Date;
}

interface ScheduleItem {
  dayOfWeek: number | null;
  openMinuteOfDay: number;
  totalOperatingMinutes: number;
  isClosed: boolean;
}

interface HolidayItem {
  id: string;
  holidayDate: string;
  reason: string;
  isFullDay: boolean;
  startAt: string | null;
  endAt: string | null;
}

interface VenueDetailProps {
  venue: {
    id: string;
    slug: string;
    name: string;
    description: string;
    address: string;
    city: string;
    locality: string;
    googleMapsUrl?: string | null;
    lat: number | null;
    lng: number | null;
    timezone: string;
    supportPhone: string;
    photos?: string[];
    amenities: string[];
    ratingAvg: number;
    ratingCount: number;
    policies: {
      advanceBookingDays: number;
      slotStepMinutes: number;
      minBookingMinutes: number;
      maxBookingMinutes: number;
      approvalDeadlineMinutes: number;
      reservationFeeMode: string;
      lateArrivalGraceMinutes: number;
      cancelPolicy: Array<{ minHoursBefore: number; refundPercent: number }>;
    };
  };
  packages: PackageItem[];
  schedules?: ScheduleItem[];
  holidays?: HolidayItem[];
  recentReviews: ReviewItem[];
  initialDate?: string;
  initialPkgId?: string;
  initialSlotIso?: string;
}

interface AvailabilityData {
  businessDate: string;
  venueTimezone: string;
  isClosed?: boolean;
  holidayReason?: string | null;
  holidays?: Array<{
    reason: string;
    isFullDay: boolean;
    startAtIso: string | null;
    endAtIso: string | null;
  }>;
  bookableDates: string[];
  slotsMeta: Array<{
    offsetMinutes: number;
    startAtIso: string;
    endAtIso: string;
    isPast: boolean;
  }>;
  packages: Array<{
    id: string;
    slotStatuses: string[];
    slotRates: Array<{
      ratePerHourPaise: number;
      effectiveRatePerHourPaise?: number;
      effectiveSlotPricePaise?: number;
      resourceFactor?: number;
      isPeak: boolean;
    }>;
  }>;
}

interface QuoteData {
  durationMinutes: number;
  totalPaise: number;
  reservationFeeMode: string;
  suggestedReservationFeePaise: number;
  remainingPayableIfFeePaidPaise: number;
}

function formatInr(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN")}`;
}

function formatTime(iso: string, tz: string): string {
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

function formatSlotBlockLabel(
  startIso: string,
  endIso: string,
  tz: string
): string {
  return `${formatTime(startIso, tz)} to ${formatTime(endIso, tz)}`;
}

function formatDateChip(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y!, m! - 1, d!)));
}

const SLOT_STYLE: Record<string, { bg: string; label: string }> = {
  AVAILABLE: {
    bg: "bg-white border-slate-200 text-[#0F172A] hover:border-[#0F172A]",
    label: "Open",
  },
  SELECTED: {
    bg: "bg-[#A3E635] border-[#0F172A] text-[#0F172A] ring-1 ring-[#0F172A]",
    label: "Selected",
  },
  PENDING_APPROVAL: {
    bg: "bg-amber-50 border-amber-200 text-amber-800",
    label: "Pending",
  },
  PENDING_PAYMENT: {
    bg: "bg-amber-50 border-amber-200 text-amber-800",
    label: "Held",
  },
  BOOKED: { bg: "bg-slate-100 border-slate-200 text-slate-400", label: "Booked" },
  BLOCKED: { bg: "bg-slate-100 border-slate-200 text-slate-400", label: "Closed" },
  PAST: { bg: "bg-slate-50 border-slate-100 text-slate-300", label: "Past" },
};

export function VenueDetailClient({
  venue,
  packages,
  schedules = [],
  holidays = [],
  recentReviews,
  initialDate,
  initialPkgId,
  initialSlotIso,
}: VenueDetailProps) {
  const [allReviews, setAllReviews] = useState<ReviewItem[]>(recentReviews);
  const [loadingReviews, setLoadingReviews] = useState(false);
  const [reviewsError, setReviewsError] = useState<string | null>(null);
  const [reviewsExpanded, setReviewsExpanded] = useState(false);
  const resolvedInitialPkgId =
    initialPkgId && packages.some((p) => p.id === initialPkgId)
      ? initialPkgId
      : (packages[0]?.id ?? "");
  const [selectedPkgId, setSelectedPkgId] = useState(resolvedInitialPkgId);
  const [selectedDate, setSelectedDate] = useState(() => {
    if (initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate)) {
      return initialDate;
    }
    return new Intl.DateTimeFormat("en-CA", { timeZone: venue.timezone }).format(
      new Date()
    );
  });
  const preselectAppliedRef = useRef(false);
  const [avail, setAvail] = useState<AvailabilityData | null>(null);
  const [startIdx, setStartIdx] = useState<number | null>(null);
  const [endIdx, setEndIdx] = useState<number | null>(null);
  const [quote, setQuote] = useState<QuoteData | null>(null);
  const [payFee, setPayFee] = useState(
    venue.policies.reservationFeeMode === "MANDATORY"
  );
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdBooking, setCreatedBooking] = useState<{
    bookingCode: string;
    status: string;
  } | null>(null);
  const [user, setUser] = useState<ClientUser | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginStep, setLoginStep] = useState<"PHONE" | "LINK_PHONE">("PHONE");

  const minSlots = Math.max(
    1,
    Math.floor(venue.policies.minBookingMinutes / venue.policies.slotStepMinutes)
  );
  const maxSlots = Math.max(
    minSlots,
    Math.floor(venue.policies.maxBookingMinutes / venue.policies.slotStepMinutes)
  );
  // Default selection picks minSlots (1 block for 1-hr venues)
  const defaultSlots = minSlots;
  const stepLabel =
    venue.policies.slotStepMinutes >= 60 &&
    venue.policies.slotStepMinutes % 60 === 0
      ? `${venue.policies.slotStepMinutes / 60}h`
      : `${venue.policies.slotStepMinutes}m`;

  const fetchAvail = useCallback(
    async (dateStr: string) => {
      setLoading(true);
      try {
        const res = await fetch(
          `/api/venues/${encodeURIComponent(venue.slug)}/availability?date=${encodeURIComponent(dateStr)}`
        );
        if (res.ok) {
          setAvail((await res.json()) as AvailabilityData);
        }
      } finally {
        setLoading(false);
      }
    },
    [venue.slug]
  );

  useEffect(() => {
    let active = true;
    (async () => {
      const [aRes, mRes] = await Promise.all([
        fetch(
          `/api/venues/${encodeURIComponent(venue.slug)}/availability?date=${encodeURIComponent(selectedDate)}`
        ),
        fetch("/api/auth/me", { cache: "no-store" }),
      ]);
      if (!active) return;
      if (aRes.ok) {
        const loadedAvail = (await aRes.json()) as AvailabilityData;
        setAvail(loadedAvail);

        // Pre-select the exact slot once when deep-linked from a homepage slot pill
        if (!preselectAppliedRef.current && initialSlotIso) {
          preselectAppliedRef.current = true;
          const targetPkg = loadedAvail.packages.find((p) => p.id === selectedPkgId);
          const idx = loadedAvail.slotsMeta.findIndex(
            (s) => s.startAtIso === initialSlotIso
          );
          if (targetPkg && idx !== -1 && targetPkg.slotStatuses[idx] === "AVAILABLE") {
            setStartIdx(idx);
            setEndIdx(idx);
            const qRes = await fetch("/api/marketplace/quote", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                venueId: venue.id,
                packageId: targetPkg.id,
                businessDate: loadedAvail.businessDate,
                startAt: loadedAvail.slotsMeta[idx]!.startAtIso,
                endAt: loadedAvail.slotsMeta[idx]!.endAtIso,
              }),
            });
            if (active && qRes.ok) {
              const q = (await qRes.json()) as QuoteData;
              setQuote(q);
              if (q.reservationFeeMode === "MANDATORY") setPayFee(true);
            }
          }
        }
      }
      if (mRes.ok) {
        const m = await mRes.json();
        setUser(m.user || null);
      }
    })();
    const id = setInterval(() => {
      void fetchAvail(selectedDate);
    }, 15_000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [venue.id, venue.slug, selectedDate, selectedPkgId, initialSlotIso, fetchAvail]);

  const pkgAvail = avail?.packages.find((p) => p.id === selectedPkgId);

  const fetchQuoteForRange = useCallback(
    async (sIdx: number | null, eIdx: number | null) => {
      if (!avail || !selectedPkgId || sIdx === null || eIdx === null) {
        setQuote(null);
        return;
      }
      const res = await fetch("/api/marketplace/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          venueId: venue.id,
          packageId: selectedPkgId,
          businessDate: avail.businessDate,
          startAt: avail.slotsMeta[sIdx]!.startAtIso,
          endAt: avail.slotsMeta[eIdx]!.endAtIso,
        }),
      });
      if (res.ok) {
        const q = (await res.json()) as QuoteData;
        setQuote(q);
        setError(null);
        if (q.reservationFeeMode === "MANDATORY") setPayFee(true);
      } else {
        setQuote(null);
        const errData = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        setError(
          errData?.error ||
            "No pricing rule is configured for this time slot yet."
        );
      }
    },
    [avail, selectedPkgId, venue.id]
  );

  function onSlotClick(idx: number) {
    if (!pkgAvail || pkgAvail.slotStatuses[idx] !== "AVAILABLE") return;
    setCreatedBooking(null);
    setError(null);

    let nextS = startIdx;
    let nextE = endIdx;

    if (nextS === null || nextE === null) {
      nextS = idx;
      let end = idx;
      for (
        let i = idx + 1;
        i <= idx + defaultSlots - 1 && i < pkgAvail.slotStatuses.length;
        i++
      ) {
        if (pkgAvail.slotStatuses[i] === "AVAILABLE") end = i;
        else break;
      }
      nextE = end;
    } else if (idx === nextS) {
      nextS = null;
      nextE = null;
    } else if (idx > nextS) {
      const contiguous = pkgAvail.slotStatuses
        .slice(nextS, idx + 1)
        .every((s) => s === "AVAILABLE");
      if (contiguous && idx - nextS + 1 <= maxSlots) {
        nextE = idx;
      } else {
        nextS = idx;
        nextE =
          idx + minSlots - 1 < pkgAvail.slotStatuses.length &&
          pkgAvail.slotStatuses[idx + minSlots - 1] === "AVAILABLE"
            ? idx + minSlots - 1
            : idx;
      }
    } else {
      const contiguous = pkgAvail.slotStatuses
        .slice(idx, nextE + 1)
        .every((s) => s === "AVAILABLE");
      if (contiguous && nextE - idx + 1 <= maxSlots) {
        nextS = idx;
      } else {
        nextS = idx;
        nextE =
          idx + minSlots - 1 < pkgAvail.slotStatuses.length &&
          pkgAvail.slotStatuses[idx + minSlots - 1] === "AVAILABLE"
            ? idx + minSlots - 1
            : idx;
      }
    }

    setStartIdx(nextS);
    setEndIdx(nextE);
    void fetchQuoteForRange(nextS, nextE);
  }

  function adjustDuration(delta: number) {
    if (!pkgAvail || startIdx === null || endIdx === null) return;
    const nextEnd = endIdx + delta;
    const span = nextEnd - startIdx + 1;
    if (span < minSlots || span > maxSlots) return;
    if (nextEnd >= pkgAvail.slotStatuses.length) return;
    if (delta > 0 && pkgAvail.slotStatuses[nextEnd] !== "AVAILABLE") return;
    setEndIdx(nextEnd);
    void fetchQuoteForRange(startIdx, nextEnd);
  }

  function submitRequest() {
    if (!avail || !selectedPkgId || startIdx === null || endIdx === null) return;
    if (!user) {
      setLoginStep("PHONE");
      setLoginOpen(true);
      return;
    }
    if (user.needsPhone || !user.phoneE164) {
      setLoginStep("LINK_PHONE");
      setLoginOpen(true);
      return;
    }
    const pkg = packages.find((p) => p.id === selectedPkgId);
    const params = new URLSearchParams({
      venueId: venue.id,
      venueSlug: venue.slug,
      venueName: venue.name,
      packageId: selectedPkgId,
      packageName: pkg?.name ?? "Selected Package",
      date: avail.businessDate,
      startAt: avail.slotsMeta[startIdx]!.startAtIso,
      endAt: avail.slotsMeta[endIdx]!.endAtIso,
      tz: venue.timezone,
      payFee: payFee ? "1" : "0",
    });
    setSubmitting(true);
    setCreatedBooking(null);
    router.push(`/checkout?${params.toString()}`);
  }

  function formatMinuteOfDay(totalMinutes: number): string {
    const normalized = ((totalMinutes % 1440) + 1440) % 1440;
    const h = Math.floor(normalized / 60);
    const m = normalized % 60;
    const suffix = h >= 12 ? "pm" : "am";
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}:${String(m).padStart(2, "0")}${suffix}`;
  }

  const defaultSchedule =
    schedules.find((s) => s.dayOfWeek === null) ?? schedules[0] ?? null;

  const sortedCancelTiers =
    venue.policies.cancelPolicy.length > 0
      ? [...venue.policies.cancelPolicy].sort(
          (a, b) => b.minHoursBefore - a.minHoursBefore
        )
      : [
          { minHoursBefore: 24, refundPercent: 100 },
          { minHoursBefore: 4, refundPercent: 50 },
          { minHoursBefore: 0, refundPercent: 0 },
        ];

  const cancelTierSummary = sortedCancelTiers
    .map((t, idx) => {
      if (t.minHoursBefore > 0) return `${t.minHoursBefore}h+: ${t.refundPercent}%`;
      const prev = sortedCancelTiers[idx - 1];
      return prev && prev.minHoursBefore > 0
        ? `Under ${prev.minHoursBefore}h: ${t.refundPercent}%`
        : `Default: ${t.refundPercent}%`;
    })
    .join(" · ");

  async function loadAllReviews() {
    setLoadingReviews(true);
    setReviewsError(null);
    try {
      const res = await fetch(
        `/api/venues/${encodeURIComponent(venue.slug)}/reviews`
      );
      if (!res.ok) {
        const errBody = await res.json().catch(() => null);
        throw new Error(
          (errBody as { error?: string } | null)?.error ||
            "Could not load all reviews. Please try again."
        );
      }
      const data = (await res.json()) as { items?: ReviewItem[] };
      setAllReviews(data.items ?? recentReviews);
      setReviewsExpanded(true);
    } catch (err) {
      setReviewsError(
        err instanceof Error ? err.message : "Could not load all reviews."
      );
    } finally {
      setLoadingReviews(false);
    }
  }

  const FEE_MODE_COPY: Record<string, string> = {
    NONE: "Pay the full amount at the ground (no online advance required).",
    OPTIONAL: "Optional online advance deducted from your final bill.",
    MANDATORY: "Online advance required to hold the slot, deducted from your final bill.",
  };

  return (
    <main className="mx-auto max-w-6xl px-4 pb-36 pt-6 sm:px-6 lg:px-8">
      <Link
        href="/"
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-[#0F172A]"
      >
        <ArrowLeft className="h-4 w-4" /> Back to venues
      </Link>

      {/* Clean Photo Hero — no gradients */}
      <section className="relative mt-4 overflow-hidden rounded-2xl bg-[#0F172A] text-white">
        {venue.photos?.[0] && (
          <>
            <Image
              src={venue.photos[0]}
              alt={venue.name}
              fill
              priority
              sizes="(max-width: 1152px) 100vw, 1152px"
              className="object-cover object-center"
            />
            <div aria-hidden="true" className="absolute inset-0 bg-[#0B1220]/70" />
          </>
        )}
        <div className="relative flex flex-wrap items-end justify-between gap-4 p-6 sm:p-8">
          <div className="max-w-2xl">
            {venue.ratingCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md bg-white/95 px-2.5 py-1 text-xs font-bold text-[#0F172A] tabular-nums">
                <Star className="h-3.5 w-3.5 fill-[#4D7C0F] text-[#4D7C0F]" />
                {venue.ratingAvg.toFixed(1)} ({venue.ratingCount})
              </span>
            )}
            <h1 className="mt-3 font-display text-3xl font-extrabold tracking-[-0.025em]">
              {venue.name}
            </h1>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-slate-200">
              {venue.description}
            </p>
            <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-200">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-[#A3E635]" />
              {venue.address || `${venue.locality}, ${venue.city}`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {(venue.googleMapsUrl || (venue.lat !== null && venue.lng !== null)) && (
              <a
                href={
                  venue.googleMapsUrl ||
                  `https://www.google.com/maps/search/?api=1&query=${venue.lat},${venue.lng}`
                }
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#A3E635] px-4 py-2.5 text-xs font-bold text-[#0F172A] transition hover:bg-[#84CC16]"
              >
                <MapPin className="h-4 w-4" /> Open in Google Maps
              </a>
            )}
            {venue.supportPhone && (
              <a
                href={`tel:${venue.supportPhone}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-[#0F172A]/80 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#0F172A]"
              >
                <Phone className="h-4 w-4" /> Call Ground
              </a>
            )}
          </div>
        </div>
      </section>

      {createdBooking && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-700" />
            <div>
              <p className="text-sm font-bold">
                Request sent · {createdBooking.bookingCode}
              </p>
              <p className="text-xs text-emerald-800">
                The turf manager usually confirms within{" "}
                {venue.policies.approvalDeadlineMinutes} min. Full refund if declined.
              </p>
            </div>
          </div>
          <Link
            href="/bookings"
            className="rounded-lg bg-[#0F172A] px-4 py-2 text-xs font-bold text-white"
          >
            View My Bookings
          </Link>
        </div>
      )}

      {error && (
        <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error}
        </div>
      )}

      {/* Package Picker */}
      <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <h2 className="font-display text-lg font-extrabold text-[#0F172A]">
          1. Choose a ground
        </h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {packages.map((p) => {
            const active = p.id === selectedPkgId;
            const discountPct =
              p.bundleMultiplier < 1
                ? Math.round((1 - p.bundleMultiplier) * 100)
                : 0;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setSelectedPkgId(p.id);
                  setStartIdx(null);
                  setEndIdx(null);
                  setQuote(null);
                }}
                className={`rounded-xl border p-4 text-left transition ${
                  active
                    ? "border-[#0F172A] bg-[#0F172A] text-white"
                    : "border-slate-200 bg-slate-50 text-[#0F172A] hover:border-slate-400"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold">{p.name}</p>
                  {discountPct > 0 && (
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        active
                          ? "bg-[#A3E635] text-[#0F172A]"
                          : "bg-[#ECFCCB] text-[#3F6212]"
                      }`}
                    >
                      {discountPct}% off
                    </span>
                  )}
                </div>
                <p
                  className={`mt-1 text-xs ${
                    active ? "text-slate-300" : "text-slate-600"
                  }`}
                >
                  {p.isWholeVenue
                    ? "Full arena · All pitches combined"
                    : `${p.resourceIds.length} pitch${p.resourceIds.length === 1 ? "" : "es"}`}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Date Strip & Interactive Slot Grid */}
      <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-extrabold text-[#0F172A]">
              2. Pick your slot
            </h2>
            <p className="text-xs text-slate-500">
              Tap an open hour, then tap a later hour or use +{stepLabel} to extend up to{" "}
              {venue.policies.maxBookingMinutes / 60} hrs.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void fetchAvail(selectedDate)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            />
            Live
          </button>
        </div>

        {avail && (
          <>
            <div className="no-scrollbar mt-3 flex gap-2 overflow-x-auto pb-1">
              {avail.bookableDates.map((d) => {
                const active = d === selectedDate;
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      setSelectedDate(d);
                      setStartIdx(null);
                      setEndIdx(null);
                      setQuote(null);
                    }}
                    className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                      active
                        ? "bg-[#0F172A] text-[#A3E635]"
                        : "border border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                    }`}
                  >
                    {formatDateChip(d)}
                  </button>
                );
              })}
            </div>

            {avail.isClosed && (
              <div
                role="status"
                className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900"
              >
                Closed on {formatDateChip(avail.businessDate)}
                {avail.holidayReason ? `: ${avail.holidayReason}` : "."} Please pick another date.
              </div>
            )}

            {!avail.isClosed && avail.holidays && avail.holidays.length > 0 && (
              <div
                role="status"
                className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900"
              >
                Partial closures today:{" "}
                {avail.holidays
                  .map((h) =>
                    h.startAtIso && h.endAtIso
                      ? `${formatSlotBlockLabel(h.startAtIso, h.endAtIso, venue.timezone)} (${h.reason})`
                      : h.reason
                  )
                  .join(" · ")}
              </div>
            )}

            <div className="mt-4 grid grid-cols-4 gap-2 sm:grid-cols-5 md:grid-cols-10">
              {avail.slotsMeta.map((s, idx) => {
                const rawStatus = pkgAvail?.slotStatuses[idx] ?? "AVAILABLE";
                const isSelected =
                  startIdx !== null &&
                  endIdx !== null &&
                  idx >= startIdx &&
                  idx <= endIdx;
                const style = isSelected
                  ? SLOT_STYLE.SELECTED
                  : (SLOT_STYLE[rawStatus] ?? SLOT_STYLE.PAST);
                const slotRate = pkgAvail?.slotRates[idx];
                const rate = slotRate?.ratePerHourPaise ?? 0;
                const slotPricePaise =
                  slotRate?.effectiveSlotPricePaise ??
                  Math.round((rate * venue.policies.slotStepMinutes) / 60);
                const clickable = rawStatus === "AVAILABLE" && rate > 0;

                return (
                  <button
                    key={s.startAtIso}
                    type="button"
                    disabled={!clickable}
                    onClick={() => onSlotClick(idx)}
                    className={`rounded-xl border px-2 py-2.5 text-center transition disabled:cursor-not-allowed ${style!.bg}`}
                  >
                    <p className="text-xs font-extrabold tabular-nums">
                      {formatSlotBlockLabel(
                        s.startAtIso,
                        s.endAtIso,
                        venue.timezone
                      )}
                    </p>
                    <p className="mt-0.5 text-[10px] font-semibold">
                      {isSelected
                        ? "Picked"
                        : rawStatus === "AVAILABLE"
                          ? rate > 0
                            ? venue.policies.slotStepMinutes === 60
                              ? `₹${Math.round(slotPricePaise / 100)}/hr`
                              : `₹${Math.round(slotPricePaise / 100)}/${venue.policies.slotStepMinutes}m`
                            : "No rate"
                          : style!.label}
                    </p>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Venue Policies, Hours, Amenities & Upcoming Closures */}
      <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <h2 className="font-display text-sm font-bold text-[#0F172A]">
          Policies, Hours &amp; Amenities
        </h2>
        <div className="mt-3 grid gap-3 text-xs text-slate-600 sm:grid-cols-2">
          <p>
            <span className="font-semibold text-[#0F172A]">Confirmation:</span>{" "}
            Every request requires manual venue approval (default deadline{" "}
            {venue.policies.approvalDeadlineMinutes} min). Full 100% refund if declined or expired.
          </p>
          <p>
            <span className="font-semibold text-[#0F172A]">Cancellations:</span>{" "}
            Before approval: 100% · {cancelTierSummary}.
          </p>
          <p>
            <span className="font-semibold text-[#0F172A]">Reservation Fee:</span>{" "}
            {FEE_MODE_COPY[venue.policies.reservationFeeMode] ?? FEE_MODE_COPY.NONE}
          </p>
          <p>
            <span className="font-semibold text-[#0F172A]">Attendance &amp; Check-In:</span>{" "}
            Reminders at 30m and 10m before start; auto-cancel at 5m if unconfirmed (skipped for bookings made &lt;60m ahead). Check-in opens 30m before start with {venue.policies.lateArrivalGraceMinutes}m late grace.
          </p>
          {defaultSchedule && (
            <p>
              <span className="font-semibold text-[#0F172A]">Operating Hours ({venue.timezone}):</span>{" "}
              {defaultSchedule.isClosed
                ? "Closed by default"
                : `${formatMinuteOfDay(defaultSchedule.openMinuteOfDay)} to ${formatMinuteOfDay(defaultSchedule.openMinuteOfDay + defaultSchedule.totalOperatingMinutes)}`}
              {" · "}Book up to {venue.policies.advanceBookingDays} days ahead.
            </p>
          )}
          {holidays.length > 0 && (
            <p>
              <span className="font-semibold text-[#0F172A]">Upcoming Closures:</span>{" "}
              {holidays
                .slice(0, 4)
                .map((h) =>
                  h.isFullDay || !h.startAt || !h.endAt
                    ? `${formatDateChip(h.holidayDate)} (All day · ${h.reason})`
                    : `${formatDateChip(h.holidayDate)} (${formatSlotBlockLabel(h.startAt, h.endAt, venue.timezone)} · ${h.reason})`
                )
                .join(" · ")}
            </p>
          )}
        </div>
        {venue.amenities.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-1.5 border-t border-slate-100 pt-3">
            {venue.amenities.map((am) => (
              <span
                key={am}
                className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700"
              >
                {am}
              </span>
            ))}
          </div>
        )}
      </section>

      {/* Verified Reviews */}
      {allReviews.length > 0 && (
        <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-lg font-extrabold text-[#0F172A]">
              Player reviews ({venue.ratingCount})
            </h2>
            {!reviewsExpanded && venue.ratingCount > allReviews.length && (
              <button
                type="button"
                disabled={loadingReviews}
                onClick={() => void loadAllReviews()}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-slate-50 disabled:opacity-50"
              >
                {loadingReviews ? "Loading…" : "View all reviews"}
              </button>
            )}
          </div>
          {reviewsError && (
            <p
              role="alert"
              className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
            >
              {reviewsError}
            </p>
          )}
          <div className="mt-3 space-y-3">
            {allReviews.map((r) => (
              <div
                key={r.id}
                className="rounded-xl border border-slate-100 bg-slate-50 p-3.5"
              >
                <p className="inline-flex items-center gap-1 text-xs font-bold text-[#3F6212]">
                  <Star className="h-3.5 w-3.5 fill-current" /> {r.rating} / 5
                </p>
                {r.comment && (
                  <p className="mt-1 text-sm text-slate-700">{r.comment}</p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Sticky Interactive Checkout Bar */}
      {quote && avail && startIdx !== null && endIdx !== null && (
        <div className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-slate-700 bg-[#0F172A] px-4 py-3 text-white shadow-2xl">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <p className="text-lg font-extrabold tabular-nums">
                  {formatInr(quote.totalPaise)}{" "}
                  <span className="text-xs font-medium text-slate-300">
                    ({(quote.durationMinutes / 60).toFixed(quote.durationMinutes % 60 === 0 ? 0 : 1)} hr)
                  </span>
                </p>
                <p className="text-[11px] text-slate-300">
                  {formatTime(avail.slotsMeta[startIdx]!.startAtIso, venue.timezone)}{" "}
                  to {formatTime(avail.slotsMeta[endIdx]!.endAtIso, venue.timezone)}
                  {quote.suggestedReservationFeePaise > 0 && payFee
                    ? ` · Advance ${formatInr(quote.suggestedReservationFeePaise)} off bill (Balance ${formatInr(quote.remainingPayableIfFeePaidPaise)})`
                    : " · Pay at the ground"}
                </p>
              </div>

              <div className="flex items-center gap-1 rounded-xl bg-[#1E293B] p-1">
                <button
                  type="button"
                  onClick={() => adjustDuration(-1)}
                  className="rounded-lg p-1.5 hover:bg-slate-700"
                  aria-label={`Minus ${stepLabel}`}
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="px-1 text-[11px] font-bold">{stepLabel}</span>
                <button
                  type="button"
                  onClick={() => adjustDuration(1)}
                  className="rounded-lg p-1.5 text-[#A3E635] hover:bg-slate-700"
                  aria-label={`Plus ${stepLabel}`}
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>

              {quote.reservationFeeMode === "OPTIONAL" &&
                quote.suggestedReservationFeePaise > 0 && (
                  <label className="flex items-center gap-1.5 text-xs text-slate-200">
                    <input
                      type="checkbox"
                      checked={payFee}
                      onChange={(e) => setPayFee(e.target.checked)}
                    />
                    Pay {formatInr(quote.suggestedReservationFeePaise)} fee
                  </label>
                )}
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={() => void submitRequest()}
              className="rounded-lg bg-[#A3E635] px-5 py-3 text-sm font-bold text-[#0F172A] transition hover:bg-[#84CC16] disabled:opacity-60"
            >
              {submitting
                ? "Requesting..."
                : user
                  ? `Request ${formatTime(avail.slotsMeta[startIdx]!.startAtIso, venue.timezone)} to ${formatTime(avail.slotsMeta[endIdx]!.endAtIso, venue.timezone)}`
                  : "Sign in to book"}
            </button>
          </div>
        </div>
      )}

      <MobileLoginModal
        open={loginOpen}
        initialStep={loginStep}
        onClose={() => setLoginOpen(false)}
        onSuccess={(loggedIn) => {
          setUser(loggedIn);
          setLoginOpen(false);
        }}
      />
    </main>
  );
}
