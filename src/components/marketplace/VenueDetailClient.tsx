"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  MapPin,
  Minus,
  Phone,
  Plus,
  RefreshCw,
  ShieldCheck,
  Star,
} from "lucide-react";
import {
  MobileLoginModal,
  type ClientUser,
} from "@/components/auth/MobileLoginModal";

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

interface VenueDetailProps {
  venue: {
    id: string;
    slug: string;
    name: string;
    description: string;
    address: string;
    city: string;
    locality: string;
    lat: number | null;
    lng: number | null;
    timezone: string;
    supportPhone: string;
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
  recentReviews: ReviewItem[];
}

interface AvailabilityData {
  businessDate: string;
  venueTimezone: string;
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
    slotRates: Array<{ ratePerHourPaise: number; isPeak: boolean }>;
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
  const formatted = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: tz,
  }).format(new Date(iso));
  return formatted.replace(/^0(?=\d:)/, "");
}

function formatSlotBlockLabel(
  startIso: string,
  endIso: string,
  tz: string
): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  const diffMin = Math.round((end.getTime() - start.getTime()) / 60_000);
  const fmtParts = (d: Date) =>
    new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: tz,
    })
      .format(d)
      .split(":")
      .map(Number);
  const [sh = 0, sm = 0] = fmtParts(start);
  const [eh = 0, em = 0] = fmtParts(end);

  if (diffMin === 60 && sm === 0 && em === 0) {
    const startH = sh === 24 || sh === 0 ? "00" : String(sh);
    const endH =
      eh === 24 || eh === 0 ? "00" : sh === 0 && eh === 1 ? "01" : String(eh);
    return `${startH}–${endH}`;
  }
  return `${formatTime(startIso, tz)}–${formatTime(endIso, tz)}`;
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
  AVAILABLE: { bg: "bg-[#F7FEE7] border-[#BEF264] text-[#3F6212]", label: "Open" },
  SELECTED: {
    bg: "bg-[#84CC16] border-[#0F172A] text-[#0F172A] ring-2 ring-[#0F172A]",
    label: "Picked",
  },
  PENDING_APPROVAL: {
    bg: "bg-blue-50 border-blue-200 text-blue-800",
    label: "Pending",
  },
  PENDING_PAYMENT: {
    bg: "bg-amber-50 border-amber-200 text-amber-800",
    label: "Held",
  },
  BOOKED: { bg: "bg-slate-200 border-slate-300 text-slate-600", label: "Booked" },
  BLOCKED: { bg: "bg-rose-50 border-rose-200 text-rose-700", label: "Closed" },
  PAST: { bg: "bg-slate-100 border-slate-200 text-slate-400", label: "Past" },
};

export function VenueDetailClient({
  venue,
  packages,
  recentReviews,
}: VenueDetailProps) {
  const [selectedPkgId, setSelectedPkgId] = useState(packages[0]?.id ?? "");
  const [selectedDate, setSelectedDate] = useState(() =>
    new Intl.DateTimeFormat("en-CA", { timeZone: venue.timezone }).format(
      new Date()
    )
  );
  const [avail, setAvail] = useState<AvailabilityData | null>(null);
  const [startIdx, setStartIdx] = useState<number | null>(null);
  const [endIdx, setEndIdx] = useState<number | null>(null);
  const [quote, setQuote] = useState<QuoteData | null>(null);
  const [payFee, setPayFee] = useState(
    venue.policies.reservationFeeMode === "MANDATORY"
  );
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdBooking, setCreatedBooking] = useState<{
    bookingCode: string;
    status: string;
  } | null>(null);
  const [user, setUser] = useState<ClientUser | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);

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
      if (aRes.ok) setAvail((await aRes.json()) as AvailabilityData);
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
  }, [venue.slug, selectedDate, fetchAvail]);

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
        if (q.reservationFeeMode === "MANDATORY") setPayFee(true);
      } else {
        setQuote(null);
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

  async function submitRequest() {
    if (!avail || !selectedPkgId || startIdx === null || endIdx === null) return;
    if (!user) {
      setLoginOpen(true);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/marketplace/bookings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          venueId: venue.id,
          packageId: selectedPkgId,
          businessDate: avail.businessDate,
          startAt: avail.slotsMeta[startIdx]!.startAtIso,
          endAt: avail.slotsMeta[endIdx]!.endAtIso,
          payReservationFee: payFee,
          notes: notes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Could not submit booking request.");
      }
      setCreatedBooking({
        bookingCode: data.booking.bookingCode,
        status: data.booking.status,
      });
      setStartIdx(null);
      setEndIdx(null);
      setQuote(null);
      setNotes("");
      await fetchAvail(selectedDate);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Booking request failed.");
      await fetchAvail(selectedDate);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="mx-auto max-w-6xl px-4 pb-36 pt-6 sm:px-6 lg:px-8">
      <Link
        href="/"
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-[#0F172A]"
      >
        <ArrowLeft className="h-4 w-4" /> Back to venues
      </Link>

      {/* Hero Header */}
      <section className="mt-4 rounded-3xl bg-[#0F172A] p-6 text-white shadow-lg sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFCCB] px-3 py-1 text-xs font-bold text-[#3F6212]">
              <Star className="h-3.5 w-3.5 fill-current" />
              {venue.ratingAvg.toFixed(1)} ({venue.ratingCount} verified)
            </span>
            <h1 className="mt-3 font-display text-3xl font-extrabold tracking-tight">
              {venue.name}
            </h1>
            <p className="mt-2 text-sm text-slate-300">{venue.description}</p>
            <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-300">
              <MapPin className="h-3.5 w-3.5 text-[#A3E635]" />
              {venue.address || `${venue.locality}, ${venue.city}`} ·{" "}
              {venue.timezone}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {venue.lat !== null && venue.lng !== null && (
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${venue.lat},${venue.lng}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#A3E635] px-4 py-2.5 text-xs font-extrabold text-[#0F172A] hover:bg-[#84CC16]"
              >
                <MapPin className="h-4 w-4" /> Directions
              </a>
            )}
            {venue.supportPhone && (
              <a
                href={`tel:${venue.supportPhone}`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-600 bg-[#1E293B] px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-700"
              >
                <Phone className="h-4 w-4" /> Call Venue
              </a>
            )}
          </div>
        </div>
      </section>

      {createdBooking && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-700" />
            <div>
              <p className="text-sm font-bold">
                Request submitted: {createdBooking.bookingCode} (
                {createdBooking.status})
              </p>
              <p className="text-xs text-emerald-800">
                Awaiting manual venue approval (~
                {venue.policies.approvalDeadlineMinutes} min). Rejected or
                unanswered requests receive a 100% refund.
              </p>
            </div>
          </div>
          <Link
            href="/bookings"
            className="rounded-xl bg-[#0F172A] px-4 py-2 text-xs font-bold text-[#A3E635]"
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

      {/* Policy Banner */}
      <section className="mt-5 grid gap-4 md:grid-cols-3">
        <div className="rounded-2xl border border-blue-200 bg-blue-50/70 p-4 md:col-span-2">
          <p className="flex items-center gap-1.5 text-xs font-bold text-blue-900">
            <ShieldCheck className="h-4 w-4" /> Mandatory Manual Approval (~
            {venue.policies.approvalDeadlineMinutes} min deadline)
          </p>
          <p className="mt-1 text-xs leading-relaxed text-blue-800">
            Every booking request requires manual approval from the venue owner
            or authorized manager. Paying a reservation fee never bypasses
            approval — rejected or unanswered requests are refunded 100%.
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="flex items-center gap-1.5 text-xs font-bold text-[#0F172A]">
            <Clock className="h-4 w-4 text-[#4D7C0F]" /> Cancellation Refunds
          </p>
          <p className="mt-1 text-xs text-slate-600">
            Pending: 100% · &gt;24h: 100% · 4–24h: 50% · &lt;4h: 0%
          </p>
        </div>
      </section>

      {/* Package Picker */}
      <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="font-display text-lg font-extrabold text-[#0F172A]">
          1. Select Package / Physical Resource
        </h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {packages.map((p) => {
            const active = p.id === selectedPkgId;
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
                    : "border-slate-200 bg-slate-50 text-[#0F172A] hover:border-[#84CC16]"
                }`}
              >
                <p className="font-bold">{p.name}</p>
                <p
                  className={`mt-1 text-xs ${
                    active ? "text-slate-300" : "text-slate-600"
                  }`}
                >
                  {p.isWholeVenue
                    ? "Whole venue (locks all grounds atomically)"
                    : `${p.resourceIds.length} physical resource${p.resourceIds.length === 1 ? "" : "s"}`}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Date Strip & Interactive Slot Grid */}
      <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-extrabold text-[#0F172A]">
              2. Pick Date &amp; Time Range (15s auto-refresh)
            </h2>
            <p className="text-xs text-slate-500">
              Tap any open slot (default {stepLabel}), then tap a later slot or
              use +{stepLabel} to extend up to{" "}
              {venue.policies.maxBookingMinutes / 60} hrs.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void fetchAvail(selectedDate)}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            />
            Refresh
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
                const rate = pkgAvail?.slotRates[idx]?.ratePerHourPaise ?? 0;
                const clickable = rawStatus === "AVAILABLE";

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
                        : rawStatus === "AVAILABLE" && rate > 0
                          ? `₹${Math.round(rate / 100)}/hr`
                          : style!.label}
                    </p>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Verified Reviews */}
      {recentReviews.length > 0 && (
        <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="font-display text-lg font-extrabold text-[#0F172A]">
            Verified Reviews ({venue.ratingCount})
          </h2>
          <div className="mt-3 space-y-3">
            {recentReviews.map((r) => (
              <div
                key={r.id}
                className="rounded-xl border border-slate-100 bg-slate-50 p-3.5"
              >
                <p className="inline-flex items-center gap-1 text-xs font-bold text-[#3F6212]">
                  <Star className="h-3.5 w-3.5 fill-current" /> {r.rating} / 5
                </p>
                <p className="mt-1 text-sm text-slate-700">
                  {r.comment || "Verified completed booking."}
                </p>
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
                  – {formatTime(avail.slotsMeta[endIdx]!.endAtIso, venue.timezone)}
                  {quote.suggestedReservationFeePaise > 0 && payFee
                    ? ` · Fee ${formatInr(quote.suggestedReservationFeePaise)} deducted (Remaining ${formatInr(quote.remainingPayableIfFeePaidPaise)})`
                    : " · Postpaid (pay after playing)"}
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
              className="rounded-xl bg-[#A3E635] px-5 py-3 text-sm font-extrabold text-[#0F172A] transition hover:bg-[#84CC16] disabled:opacity-60"
            >
              {submitting
                ? "Submitting..."
                : user
                  ? "Submit Booking Request"
                  : "Sign In & Request"}
            </button>
          </div>
        </div>
      )}

      <MobileLoginModal
        open={loginOpen}
        onClose={() => setLoginOpen(false)}
        onSuccess={(loggedIn) => {
          setUser(loggedIn);
          setLoginOpen(false);
        }}
      />
    </main>
  );
}
