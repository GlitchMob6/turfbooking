"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import {
  Calendar,
  Clock,
  LogOut,
  MapPin,
  RefreshCw,
  Shield,
  Sparkles,
  Sun,
  Moon,
  User as UserIcon,
  Zap,
  Check,
  ArrowRight,
  Info,
} from "lucide-react";
import type { AvailabilityPayload, SlotState } from "@/lib/bookings";
import { formatINR } from "@/lib/utils";
import {
  MobileLoginModal,
  type ClientUser,
} from "@/components/auth/MobileLoginModal";
import { CheckoutDrawer } from "@/components/booking/CheckoutDrawer";
import type { PriceQuote } from "@/lib/pricing";

interface Props {
  initialAvailability: AvailabilityPayload;
}

const SLOT_GROUPS = [
  { key: "morning", label: "Morning", icon: Sun, startOffset: 0, endOffset: 390 }, // 05:30 – 12:00
  { key: "afternoon", label: "Afternoon", icon: Sun, startOffset: 390, endOffset: 750 }, // 12:00 – 18:00
  { key: "evening", label: "Floodlight Evening", icon: Zap, startOffset: 750, endOffset: 1110 }, // 18:00 – 00:00
  { key: "latenight", label: "Late Night", icon: Moon, startOffset: 1110, endOffset: 1200 }, // 00:00 – 01:30
] as const;

export function BookingApp({ initialAvailability }: Props) {
  const [availability, setAvailability] =
    useState<AvailabilityPayload>(initialAvailability);
  const [selectedDate, setSelectedDate] = useState(
    initialAvailability.businessDate
  );
  const [selectedTurfCode, setSelectedTurfCode] = useState(
    initialAvailability.turfs[0]?.code || "A"
  );
  const [scope, setScope] = useState<"GROUND" | "FULL_TURF">("GROUND");
  const [selectedGroundIndex, setSelectedGroundIndex] = useState(0);

  // Range selection by slot index [startIdx, endIdxExclusive)
  const [startIdx, setStartIdx] = useState<number | null>(null);
  const [endIdx, setEndIdx] = useState<number | null>(null);
  const [selectionHint, setSelectionHint] = useState<string | null>(null);

  const [refreshing, setRefreshing] = useState(false);
  const [user, setUser] = useState<ClientUser | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginStep, setLoginStep] = useState<"PHONE" | "USERNAME">("PHONE");
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [quote, setQuote] = useState<PriceQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);

  const activeTurf = useMemo(
    () =>
      availability.turfs.find((t) => t.code === selectedTurfCode) ??
      availability.turfs[0],
    [availability.turfs, selectedTurfCode]
  );

  const activeGround =
    scope === "GROUND"
      ? activeTurf?.grounds[selectedGroundIndex] ?? activeTurf?.grounds[0]
      : null;

  const currentStatuses: SlotState[] = useMemo(() => {
    if (!activeTurf) return [];
    if (scope === "FULL_TURF") return activeTurf.fullTurfStatuses;
    return activeGround?.slotStatuses ?? [];
  }, [activeTurf, activeGround, scope]);

  const fetchUser = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      setUser(data.user || null);
      if (data.user?.needsUsername) {
        setLoginStep("USERNAME");
        setLoginOpen(true);
      }
    } catch {
      // Ignore transient network errors
    }
  }, []);

  const fetchAvailability = useCallback(
    async (dateStr: string, showSpinner = false) => {
      if (showSpinner) setRefreshing(true);
      try {
        const res = await fetch(`/api/availability?date=${dateStr}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as AvailabilityPayload;
        setAvailability(data);
      } finally {
        if (showSpinner) setRefreshing(false);
      }
    },
    []
  );

  useEffect(() => {
    const t = setTimeout(() => {
      void fetchUser();
    }, 0);
    return () => clearTimeout(t);
  }, [fetchUser]);

  // Poll availability every 15 seconds & on window focus for live accuracy
  useEffect(() => {
    const interval = setInterval(() => {
      fetchAvailability(selectedDate, false);
    }, 15000);
    const onFocus = () => fetchAvailability(selectedDate, false);
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", onFocus);
    };
  }, [selectedDate, fetchAvailability]);

  // Reset slot selection whenever context changes
  function clearSelection() {
    setStartIdx(null);
    setEndIdx(null);
    setQuote(null);
    setSelectionHint(null);
  }

  function handleDateChange(dateStr: string) {
    setSelectedDate(dateStr);
    clearSelection();
    fetchAvailability(dateStr, true);
  }

  function isContiguousAvailable(from: number, toExclusive: number): boolean {
    if (from < 0 || toExclusive > currentStatuses.length) return false;
    for (let i = from; i < toExclusive; i++) {
      if (currentStatuses[i] !== "AVAILABLE") return false;
    }
    return true;
  }

  function handleSlotClick(idx: number) {
    setSelectionHint(null);
    if (currentStatuses[idx] !== "AVAILABLE") return;

    // First click (or restart): auto-select 1 hour (2 slots) if contiguous
    if (startIdx === null || endIdx === null) {
      if (isContiguousAvailable(idx, idx + 2)) {
        setStartIdx(idx);
        setEndIdx(idx + 2);
      } else {
        setStartIdx(idx);
        setEndIdx(null);
        setSelectionHint(
          "Minimum booking is 1 hour (2 consecutive slots). Pick another starting slot."
        );
      }
      return;
    }

    // Clicking inside existing start resets to that start
    if (idx === startIdx) {
      clearSelection();
      return;
    }

    // Extend/adjust end if clicking after start
    if (idx > startIdx) {
      const candidateEnd = idx + 1;
      const slotCount = candidateEnd - startIdx;
      if (slotCount < 2) {
        setSelectionHint("Minimum booking duration is 1 hour (2 slots).");
        return;
      }
      if (slotCount > 12) {
        setSelectionHint("Maximum single booking duration is 6 hours.");
        return;
      }
      if (!isContiguousAvailable(startIdx, candidateEnd)) {
        // Jump start to new slot cleanly if there's an obstacle between
        if (isContiguousAvailable(idx, idx + 2)) {
          setStartIdx(idx);
          setEndIdx(idx + 2);
          setSelectionHint("Started a new 1-hour selection after the booked slot.");
        } else {
          setSelectionHint("Selected range crosses an unavailable slot.");
        }
        return;
      }
      setEndIdx(candidateEnd);
      return;
    }

    // Clicking before start moves start there
    if (isContiguousAvailable(idx, idx + 2)) {
      setStartIdx(idx);
      setEndIdx(idx + 2);
    } else {
      setSelectionHint("Cannot start a 1-hour booking here.");
    }
  }

  // Fetch authoritative server price quote whenever a valid selection changes
  useEffect(() => {
    if (
      startIdx === null ||
      endIdx === null ||
      !activeTurf ||
      endIdx - startIdx < 2
    ) {
      return;
    }

    const startMeta = availability.slotsMeta[startIdx];
    const endMeta = availability.slotsMeta[endIdx - 1];
    if (!startMeta || !endMeta) return;

    let cancelled = false;
    const t = setTimeout(() => setQuoteLoading(true), 0);
    fetch("/api/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        turfId: activeTurf.id,
        scope,
        groundId: scope === "GROUND" ? activeGround?.id ?? null : null,
        businessDate: availability.businessDate,
        startAt: startMeta.startAtIso,
        endAt: endMeta.endAtIso,
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data) setQuote(data);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setQuoteLoading(false);
      });

    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [startIdx, endIdx, activeTurf, activeGround, scope, availability]);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    setUser(null);
  }

  const activeDateInfo = availability.bookableDates.find(
    (d) => d.date === availability.businessDate
  );

  const selectionSummary =
    startIdx !== null && endIdx !== null && activeTurf
      ? {
          turfId: activeTurf.id,
          turfName: activeTurf.name,
          turfCode: activeTurf.code,
          scope,
          groundId: scope === "GROUND" ? activeGround?.id ?? null : null,
          groundLabel:
            scope === "FULL_TURF"
              ? `${activeTurf.grounds.map((g) => g.code).join(" + ")}`
              : activeGround?.name || `Ground ${activeTurf.code}1`,
          businessDate: availability.businessDate,
          dateLabel: activeDateInfo?.label || availability.businessDate,
          startAtIso: availability.slotsMeta[startIdx]!.startAtIso,
          endAtIso: availability.slotsMeta[endIdx - 1]!.endAtIso,
          startLabel: availability.slotsMeta[startIdx]!.startLabel,
          endLabel: availability.slotsMeta[endIdx - 1]!.endLabel,
          durationMinutes: (endIdx - startIdx) * 30,
        }
      : null;

  const fullTurfDiscountPct = activeTurf
    ? Math.round((2 - activeTurf.fullTurfMultiplier) * 50)
    : 5;

  return (
    <div className="min-h-screen pb-40 sm:pb-32">
      {/* Header */}
      <header className="safe-top sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-3 sm:px-6">
          <Link href="/" className="flex min-w-0 items-center gap-2 sm:gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-700 text-white shadow-sm">
              <span className="text-sm font-black tracking-tight">GP</span>
            </div>
            <div className="min-w-0">
              <span className="mobile-header-brand block truncate text-base font-bold leading-tight text-slate-900">
                {availability.settings.brandName}
              </span>
              <span className="hidden items-center gap-1 text-[11px] font-medium text-emerald-700 sm:flex">
                <Clock className="h-3 w-3" />
                Open {availability.settings.openLabel} – {availability.settings.closeLabel} IST
              </span>
            </div>
          </Link>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-3">
            <Link
              href="/bookings"
              className="whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 sm:px-3 sm:text-sm"
            >
              My Bookings
            </Link>
            <Link
              href="/admin"
              className="hidden items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 sm:flex"
            >
              <Shield className="h-3.5 w-3.5" />
              Admin
            </Link>
            {user ? (
              <div className="flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 py-1 pl-3 pr-1.5">
                <span className="text-xs font-semibold text-emerald-900 sm:text-sm">
                  Hi, {user.username || "Player"}
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="rounded-full p-1 text-emerald-700 transition hover:bg-emerald-200/70"
                  title="Sign out"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setLoginStep("PHONE");
                  setLoginOpen(true);
                }}
                className="flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-800 sm:text-sm"
              >
                <UserIcon className="h-3.5 w-3.5" />
                Login
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 pt-6 sm:px-6">
        {/* Hero strip */}
        <section className="mobile-hero-card overflow-hidden rounded-3xl border border-emerald-200/70 bg-gradient-to-br from-emerald-50 via-white to-slate-50 p-6 shadow-xs sm:p-8">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-emerald-800 shadow-xs ring-1 ring-emerald-200">
                <Sparkles className="h-3.5 w-3.5" />
                3 Championship Turfs • 6 Box Cricket Grounds • 5-Day Pre-Booking
              </div>
              <h1 className="mt-3 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
                Book your next cricket match in seconds.
              </h1>
              <p className="mt-2 text-sm text-slate-600 sm:text-base">
                Pick any half-hour window from{" "}
                <strong className="text-slate-900">5:30 AM to 1:30 AM</strong>{" "}
                (minimum 1 hour). Book a single ground or combine both grounds for a full turf match.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 ring-1 ring-slate-200">
                <MapPin className="h-3.5 w-3.5 text-emerald-700" />
                Turfs A, B & C
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 ring-1 ring-slate-200">
                <Clock className="h-3.5 w-3.5 text-emerald-700" />
                30-Min Flexibility
              </span>
            </div>
          </div>
        </section>

        {/* Step 1: 5-Day Rolling Date Strip */}
        <section>
          <div className="mb-2.5 flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Calendar className="h-4 w-4 text-emerald-700" />
              1. Select Date
            </div>
            <button
              type="button"
              onClick={() => fetchAvailability(selectedDate, true)}
              className="flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-emerald-700"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
              />
              Refresh live slots
            </button>
          </div>
          <div className="no-scrollbar flex gap-2.5 overflow-x-auto pb-1">
            {availability.bookableDates.map((d) => {
              const active = d.date === availability.businessDate;
              return (
                <button
                  key={d.date}
                  type="button"
                  onClick={() => handleDateChange(d.date)}
                  className={`mobile-date-pill flex min-w-[104px] shrink-0 flex-col items-center rounded-2xl border px-3.5 py-2.5 text-center transition ${
                    active
                      ? "border-emerald-700 bg-emerald-700 text-white shadow-sm"
                      : "border-slate-200 bg-white text-slate-800 hover:border-emerald-300 hover:bg-emerald-50/40"
                  }`}
                >
                  <span
                    className={`text-[11px] font-semibold uppercase tracking-wide ${
                      active ? "text-emerald-100" : "text-slate-500"
                    }`}
                  >
                    {d.isLateNightGrace ? "Late Night" : d.dayShort}
                  </span>
                  <span className="mt-0.5 text-xl font-bold leading-none tabular-nums">
                    {d.dayNum}
                  </span>
                  <span
                    className={`mt-1 text-[11px] font-medium ${
                      active ? "text-emerald-100" : "text-slate-500"
                    }`}
                  >
                    {d.isLateNightGrace
                      ? "00:00–01:30"
                      : d.label === "Today" || d.label === "Tomorrow"
                        ? d.label
                        : d.monthShort}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Step 2: Turf A / B / C Cards */}
        <section>
          <h2 className="mb-2.5 text-sm font-bold text-slate-900">
            2. Choose Turf (A, B or C)
          </h2>
          <div className="grid gap-3 md:grid-cols-3">
            {availability.turfs.map((turf) => {
              const active = turf.code === selectedTurfCode;
              const minRate = Math.min(
                ...turf.slotRates.map((r) => r.ratePerHourPaise)
              );
              const peakRate = Math.max(
                ...turf.slotRates.map((r) => r.ratePerHourPaise)
              );
              const availCount = turf.grounds.reduce(
                (acc, g) =>
                  acc + g.slotStatuses.filter((s) => s === "AVAILABLE").length,
                0
              );

              return (
                <button
                  key={turf.id}
                  type="button"
                  onClick={() => {
                    setSelectedTurfCode(turf.code);
                    setSelectedGroundIndex(0);
                    clearSelection();
                  }}
                  className={`flex flex-col rounded-2xl border p-4 text-left transition ${
                    active
                      ? "border-emerald-600 bg-white shadow-md ring-2 ring-emerald-100"
                      : "border-slate-200 bg-white hover:border-slate-300"
                  }`}
                >
                  <div className="flex w-full items-start justify-between">
                    <span
                      className={`inline-flex h-8 items-center rounded-lg px-2.5 text-xs font-bold ${
                        active
                          ? "bg-emerald-700 text-white"
                          : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      TURF {turf.code}
                    </span>
                    <span className="text-[11px] font-semibold text-emerald-700 tabular-nums">
                      {Math.floor(availCount / 2)} hrs open
                    </span>
                  </div>

                  <h3 className="mt-3 text-base font-bold text-slate-900">
                    {turf.name.replace(/^Turf [A-Z] — /, "")}
                  </h3>
                  <p className="mt-1 line-clamp-2 text-xs text-slate-500">
                    {turf.description}
                  </p>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {turf.amenities.slice(0, 3).map((a) => (
                      <span
                        key={a}
                        className="rounded-md bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-600 ring-1 ring-slate-200/70"
                      >
                        {a}
                      </span>
                    ))}
                  </div>

                  <div className="mt-auto flex w-full items-baseline justify-between border-t border-slate-100 pt-3 mt-4">
                    <div>
                      <span className="text-sm font-bold text-slate-900 tabular-nums">
                        {formatINR(minRate)}
                      </span>
                      <span className="text-[11px] text-slate-500">/hr day</span>
                    </div>
                    <div className="text-[11px] font-medium text-amber-700 tabular-nums">
                      Peak {formatINR(peakRate)}/hr
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Step 3: Ground 1 / Ground 2 / Full Turf + Slot Grid */}
        {activeTurf && (
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
            <div className="flex flex-col justify-between gap-4 border-b border-slate-100 pb-4 lg:flex-row lg:items-center">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  3. Select Ground & Time Slot ({activeTurf.name})
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Tap a start slot to auto-select 1 hour, then tap a later slot to extend (up to 6 hrs).
                </p>
              </div>

              <div className="inline-flex flex-wrap gap-1.5 rounded-xl bg-slate-100 p-1">
                {activeTurf.grounds.map((g, idx) => {
                  const isActive =
                    scope === "GROUND" && selectedGroundIndex === idx;
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => {
                        setScope("GROUND");
                        setSelectedGroundIndex(idx);
                        clearSelection();
                      }}
                      className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                        isActive
                          ? "bg-white text-emerald-800 shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {g.name}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    setScope("FULL_TURF");
                    clearSelection();
                  }}
                  className={`flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                    scope === "FULL_TURF"
                      ? "bg-emerald-700 text-white shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Full Turf ({activeTurf.code}1 + {activeTurf.code}2)
                  {fullTurfDiscountPct > 0 && (
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        scope === "FULL_TURF"
                          ? "bg-white/20 text-white"
                          : "bg-emerald-100 text-emerald-800"
                      }`}
                    >
                      {fullTurfDiscountPct}% OFF
                    </span>
                  )}
                </button>
              </div>
            </div>

            {/* Legend */}
            <div className="mt-4 flex flex-wrap items-center gap-4 text-[11px] font-medium text-slate-600">
              <span className="flex items-center gap-1.5">
                <span className="h-3 w-3 rounded border border-emerald-300 bg-emerald-50" />
                Available
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-3 w-3 rounded bg-emerald-700" />
                Selected
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-3 w-3 rounded border border-amber-300 bg-amber-100" />
                Checkout Hold
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-3 w-3 rounded border border-slate-300 bg-slate-200" />
                Booked
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-3 w-3 rounded border border-rose-300 bg-rose-100" />
                Maintenance
              </span>
              <span className="flex items-center gap-1.5">
                <Zap className="h-3 w-3 text-amber-600" />
                Floodlight Peak Rate
              </span>
            </div>

            {selectionHint && (
              <div className="mt-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900">
                <Info className="h-4 w-4 shrink-0" />
                {selectionHint}
              </div>
            )}

            {/* Slot Groups */}
            <div className="mt-5 space-y-6">
              {SLOT_GROUPS.map((group) => {
                const groupSlots = availability.slotsMeta
                  .map((slot, idx) => ({ slot, idx }))
                  .filter(
                    ({ slot }) =>
                      slot.offsetMinutes >= group.startOffset &&
                      slot.offsetMinutes < group.endOffset
                  );
                const Icon = group.icon;

                return (
                  <div key={group.key}>
                    <div className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500">
                      <Icon
                        className={`h-3.5 w-3.5 ${
                          group.key === "evening"
                            ? "text-amber-600"
                            : "text-emerald-700"
                        }`}
                      />
                      {group.label}
                      {group.key === "latenight" && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold normal-case text-slate-500">
                          Next Morning
                        </span>
                      )}
                    </div>

                    <div className="mobile-slot-grid grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                      {groupSlots.map(({ slot, idx }) => {
                        const status = currentStatuses[idx] ?? "PAST";
                        const rate = activeTurf.slotRates[idx];
                        const isSelected =
                          startIdx !== null &&
                          endIdx !== null &&
                          idx >= startIdx &&
                          idx < endIdx;
                        const isSingleStart = startIdx === idx && endIdx === null;
                        const disabled = status !== "AVAILABLE";

                        const halfPrice = rate
                          ? scope === "FULL_TURF"
                            ? Math.round(
                                (rate.halfHourPaise * activeTurf.fullTurfMultiplier) /
                                  100
                              ) * 100
                            : rate.halfHourPaise
                          : 0;

                        let styleClass =
                          "border-emerald-200 bg-emerald-50/55 text-slate-900 hover:border-emerald-500 hover:bg-emerald-50";
                        if (isSelected || isSingleStart) {
                          styleClass =
                            "border-emerald-800 bg-emerald-700 text-white shadow-sm";
                        } else if (status === "BOOKED") {
                          styleClass =
                            "border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed";
                        } else if (status === "HOLD") {
                          styleClass =
                            "border-amber-200 bg-amber-50 text-amber-700 cursor-not-allowed";
                        } else if (status === "BLOCKED") {
                          styleClass =
                            "border-rose-200 bg-rose-50 text-rose-600 cursor-not-allowed";
                        } else if (status === "PAST") {
                          styleClass =
                            "border-slate-100 bg-slate-50 text-slate-300 cursor-not-allowed";
                        }

                        return (
                          <button
                            key={slot.offsetMinutes}
                            type="button"
                            disabled={disabled}
                            onClick={() => handleSlotClick(idx)}
                            className={`mobile-slot-card relative flex flex-col items-start rounded-xl border px-3 py-2.5 text-left transition ${styleClass}`}
                          >
                            <div className="flex w-full items-center justify-between gap-1">
                              <span className="text-xs font-bold tabular-nums">
                                {slot.startLabel.replace(" AM", "a").replace(" PM", "p")}
                              </span>
                              {isSelected ? (
                                <Check className="h-3.5 w-3.5 text-white" />
                              ) : rate?.isPeak && status === "AVAILABLE" ? (
                                <Zap className="h-3 w-3 text-amber-500" />
                              ) : null}
                            </div>
                            <span
                              className={`mt-0.5 text-[10px] tabular-nums ${
                                isSelected || isSingleStart
                                  ? "text-emerald-100"
                                  : "text-slate-500"
                              }`}
                            >
                              to {slot.endLabel.replace(" AM", "a").replace(" PM", "p")}
                            </span>
                            <span
                              className={`mt-1.5 text-[11px] font-semibold tabular-nums ${
                                isSelected || isSingleStart
                                  ? "text-white"
                                  : status === "AVAILABLE"
                                    ? "text-emerald-800"
                                    : ""
                              }`}
                            >
                              {status === "AVAILABLE"
                                ? formatINR(halfPrice)
                                : status === "BOOKED"
                                  ? "Booked"
                                  : status === "HOLD"
                                    ? "On Hold"
                                    : status === "BLOCKED"
                                      ? "Blocked"
                                      : "Passed"}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </main>

      {/* Sticky Bottom Booking Bar */}
      {selectionSummary && (
        <div className="mobile-sticky-bar fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 shadow-[0_-8px_30px_rgba(15,23,42,0.08)] backdrop-blur-md">
          <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 pt-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:pb-3.5">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-slate-900">
                    Turf {selectionSummary.turfCode} • {selectionSummary.groundLabel}
                  </span>
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                    {selectionSummary.durationMinutes / 60} hr
                  </span>
                </div>
                <p className="text-xs text-slate-600 tabular-nums">
                  {selectionSummary.dateLabel} • {selectionSummary.startLabel} –{" "}
                  {selectionSummary.endLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={clearSelection}
                className="text-xs font-medium text-slate-400 underline hover:text-slate-700"
              >
                Clear
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 sm:justify-end">
              <div className="text-left sm:text-right">
                <p className="text-[11px] font-medium text-slate-500">
                  {quoteLoading ? "Calculating..." : "Total Payable"}
                </p>
                <p className="text-xl font-extrabold leading-tight text-slate-900 tabular-nums">
                  {quote ? formatINR(quote.totalPaise) : "—"}
                </p>
                {quote && quote.discountPaise > 0 && (
                  <p className="text-[10px] font-semibold text-emerald-700">
                    Includes {formatINR(quote.discountPaise)} full-turf savings
                  </p>
                )}
              </div>

              <button
                type="button"
                disabled={!quote || quoteLoading}
                onClick={() => setCheckoutOpen(true)}
                className="flex items-center gap-2 rounded-xl bg-emerald-700 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-800 disabled:opacity-50"
              >
                Continue to Book
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      <MobileLoginModal
        open={loginOpen}
        onClose={() => setLoginOpen(false)}
        initialStep={loginStep}
        existingPhone={user?.phoneE164 || ""}
        onSuccess={(loggedUser) => {
          setUser(loggedUser);
          fetchUser();
        }}
      />

      <CheckoutDrawer
        open={checkoutOpen}
        onClose={() => setCheckoutOpen(false)}
        selection={selectionSummary}
        quote={quote}
        user={user}
        payAtTurfEnabled={availability.settings.payAtTurfEnabled}
        holdDurationMinutes={availability.settings.holdDurationMinutes}
        maxUnpaidAllowed={availability.settings.maxUnpaidBookingsPerUser}
        onBookingComplete={() => {
          clearSelection();
          fetchAvailability(selectedDate, false);
          fetchUser();
        }}
        onRequireLogin={() => {
          setCheckoutOpen(false);
          setLoginStep("PHONE");
          setLoginOpen(true);
        }}
      />
    </div>
  );
}
