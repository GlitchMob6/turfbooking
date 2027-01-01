"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Ban,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  LogOut,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  UserCheck,
  Wallet,
  XCircle,
} from "lucide-react";
import {
  ApproveBookingModal,
  CompleteCollectModal,
  NoShowBookingModal,
  RejectBookingModal,
} from "./BookingActionModals";
import { QrCheckInModal } from "./QrCheckInModal";
import {
  computeExpectedRemainingPaise,
  computeStaffOperationalCounts,
  formatPaiseInr,
  formatSlotTimeRange,
  formatStaffDateLabel,
  formatStaffErrorMessage,
  getStaffApprovalCountdown,
  getStaffBookingStatusMeta,
  getStaffFeeStatusLabel,
  getTodayDateInTimezone,
  isStaffBookingActionAllowed,
  resolveStaffVenuePermissions,
  safeParseJson,
  shouldApplyStaffResponse,
  STAFF_STATUS_FILTER_OPTIONS,
} from "./staffUtils";
import type {
  StaffAssignedVenue,
  StaffBookingRow,
  StaffBookingsResponse,
  StaffMeResponse,
  StaffStatusFilter,
} from "./types";

interface StaffPortalShellProps {
  actorName: string;
  role: string;
}

const PAGE_SIZE = 50;
const POLL_INTERVAL_MS = 15_000;

export function StaffPortalShell({ actorName, role }: StaffPortalShellProps) {
  const router = useRouter();

  const [venues, setVenues] = useState<StaffAssignedVenue[]>([]);
  const [venueId, setVenueId] = useState("");
  const [selectedDate, setSelectedDate] = useState("");
  const [meLoading, setMeLoading] = useState(true);
  const [meError, setMeError] = useState<string | null>(null);

  const [bookings, setBookings] = useState<StaffBookingRow[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);

  const [statusFilter, setStatusFilter] = useState<StaffStatusFilter>("ALL");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [qrOpen, setQrOpen] = useState(false);
  const [qrInitialCode, setQrInitialCode] = useState<string | null>(null);
  const [approveTarget, setApproveTarget] = useState<StaffBookingRow | null>(null);
  const [rejectTarget, setRejectTarget] = useState<StaffBookingRow | null>(null);
  const [completeTarget, setCompleteTarget] = useState<StaffBookingRow | null>(null);
  const [noShowTarget, setNoShowTarget] = useState<StaffBookingRow | null>(null);

  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const activeVenueRef = useRef("");
  const activeDateRef = useRef("");

  const activeVenue = useMemo(
    () => venues.find((v) => v.venueId === venueId) ?? null,
    [venues, venueId]
  );
  const activeTimezone = activeVenue?.venueTimezone || "Asia/Kolkata";

  const permissions = useMemo(
    () =>
      resolveStaffVenuePermissions({
        role,
        venueId,
        assignedVenues: venues,
      }),
    [role, venueId, venues]
  );

  const counts = useMemo(
    () => computeStaffOperationalCounts(bookings),
    [bookings]
  );

  // Deduplicate venues for switcher dropdown while keeping all rows in `venues`
  // so duplicate active assignment intersection remains strictly fail-closed.
  const uniqueVenues = useMemo(() => {
    const seen = new Set<string>();
    const out: StaffAssignedVenue[] = [];
    for (const v of venues) {
      if (!v.venueId || seen.has(v.venueId)) continue;
      seen.add(v.venueId);
      out.push(v);
    }
    return out;
  }, [venues]);

  const loadMe = useCallback(async () => {
    setMeLoading(true);
    setMeError(null);
    try {
      const res = await fetch("/api/staff/me", { cache: "no-store" });
      const data = await safeParseJson(res);
      if (!res.ok) {
        setMeError(
          typeof data.error === "string"
            ? data.error
            : "Could not load your assigned venues."
        );
        setVenues([]);
        return;
      }
      const parsed = data as unknown as StaffMeResponse;
      const list = Array.isArray(parsed?.user?.assignedVenues)
        ? parsed.user.assignedVenues
        : [];
      setVenues(list);
      const firstValid = list.find((v) => typeof v.venueId === "string" && v.venueId);
      if (firstValid?.venueId) {
        setVenueId((prev) => prev || firstValid.venueId!);
        setSelectedDate((prev) =>
          prev || getTodayDateInTimezone(firstValid.venueTimezone || "Asia/Kolkata")
        );
      }
    } catch (err) {
      setMeError(
        formatStaffErrorMessage(err, "Could not load your assigned venues.")
      );
      setVenues([]);
    } finally {
      setMeLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadMe();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadMe]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    activeVenueRef.current = venueId;
    activeDateRef.current = selectedDate;
  }, [venueId, selectedDate]);

  const loadBookings = useCallback(
    async (opts?: { silent?: boolean; targetOffset?: number }) => {
      const silent = opts?.silent ?? false;
      const targetOffset = opts?.targetOffset ?? offset;
      if (!venueId || !permissions.canViewBookings) {
        abortRef.current?.abort();
        setBookings([]);
        setTotal(0);
        setHasMore(false);
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const reqId = ++requestIdRef.current;
      const reqVenueId = venueId;
      const reqDate = selectedDate;

      if (!silent) {
        setLoading(true);
        setError(null);
      }

      try {
        const params = new URLSearchParams({
          venueId: reqVenueId,
          limit: String(PAGE_SIZE),
          offset: String(targetOffset),
        });
        if (reqDate) params.set("date", reqDate);
        if (statusFilter !== "ALL") params.set("status", statusFilter);
        if (appliedSearch) params.set("search", appliedSearch);

        const res = await fetch(`/api/staff/bookings?${params.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const data = await safeParseJson(res);
        if (
          !shouldApplyStaffResponse({
            requestId: reqId,
            latestRequestId: requestIdRef.current,
            requestedVenueId: reqVenueId,
            activeVenueId: activeVenueRef.current,
            requestedDate: reqDate,
            activeDate: activeDateRef.current,
          })
        ) {
          return;
        }
        if (!res.ok) {
          if (!silent) {
            setError(
              typeof data.error === "string"
                ? data.error
                : "Could not load bookings."
            );
          }
          return;
        }
        const payload = data as unknown as StaffBookingsResponse;
        setBookings(Array.isArray(payload.items) ? payload.items : []);
        setTotal(typeof payload.total === "number" ? payload.total : 0);
        setOffset(typeof payload.offset === "number" ? payload.offset : targetOffset);
        setHasMore(payload.hasMore === true);
      } catch (err) {
        const msg = formatStaffErrorMessage(err, "Could not load bookings.");
        if (!msg) return; // Aborted request
        if (
          !silent &&
          shouldApplyStaffResponse({
            requestId: reqId,
            latestRequestId: requestIdRef.current,
            requestedVenueId: reqVenueId,
            activeVenueId: activeVenueRef.current,
            requestedDate: reqDate,
            activeDate: activeDateRef.current,
          })
        ) {
          setError(msg);
        }
      } finally {
        if (
          !silent &&
          reqId === requestIdRef.current
        ) {
          setLoading(false);
        }
      }
    },
    [appliedSearch, offset, permissions.canViewBookings, selectedDate, statusFilter, venueId]
  );

  useEffect(() => {
    if (!venueId || !permissions.canViewBookings) return;
    const initial = window.setTimeout(() => {
      void loadBookings({ silent: false, targetOffset: offset });
    }, 0);
    const poll = window.setInterval(() => {
      void loadBookings({ silent: true, targetOffset: offset });
    }, POLL_INTERVAL_MS);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(poll);
      abortRef.current?.abort();
    };
  }, [loadBookings, offset, permissions.canViewBookings, venueId]);

  function handleVenueChange(nextVenueId: string) {
    abortRef.current?.abort();
    requestIdRef.current += 1;
    const nextVenue = uniqueVenues.find((v) => v.venueId === nextVenueId);
    setVenueId(nextVenueId);
    setSelectedDate(
      nextVenue
        ? getTodayDateInTimezone(nextVenue.venueTimezone || "Asia/Kolkata")
        : ""
    );
    setBookings([]);
    setTotal(0);
    setOffset(0);
    setHasMore(false);
    setError(null);
    setNotice(null);
    setApproveTarget(null);
    setRejectTarget(null);
    setCompleteTarget(null);
    setNoShowTarget(null);
    setQrOpen(false);
    setQrInitialCode(null);
  }

  function handleDateChange(nextDate: string) {
    abortRef.current?.abort();
    requestIdRef.current += 1;
    setSelectedDate(nextDate);
    setBookings([]);
    setTotal(0);
    setOffset(0);
    setHasMore(false);
    setError(null);
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    setOffset(0);
    setAppliedSearch(searchInput.trim());
  }

  async function handleLogout() {
    try {
      await fetch("/api/admin/auth/logout", { method: "POST" });
    } finally {
      router.push("/admin/login");
      router.refresh();
    }
  }

  function handleActionSuccess(message: string) {
    setNotice(message);
    setError(null);
    void loadBookings({ silent: false, targetOffset: offset });
  }

  function openCheckInModal(bookingCode?: string) {
    setQrInitialCode(bookingCode ?? null);
    setQrOpen(true);
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 overflow-x-hidden p-3 sm:p-6">
      {/* Header */}
      <header className="rounded-2xl bg-[#0F172A] px-4 py-4 text-white sm:px-6 sm:py-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#A3E635]">
              BookYourPlay (BYP) · Ground Staff Operations
            </p>
            <h1 className="mt-1 truncate font-display text-xl font-extrabold sm:text-2xl">
              {actorName}
            </h1>
            {activeVenue && (
              <p className="mt-0.5 text-xs text-slate-300">
                {activeVenue.venueName} · {activeTimezone}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {permissions.canCheckIn && venueId && (
              <button
                type="button"
                onClick={() => openCheckInModal()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#A3E635] px-4 py-2 text-sm font-bold text-[#0F172A] hover:bg-[#84CC16]"
              >
                <QrCode className="h-4 w-4" /> Scan QR / Code
              </button>
            )}
            <button
              type="button"
              disabled={!venueId || !permissions.canViewBookings || loading}
              onClick={() => void loadBookings({ silent: false, targetOffset: offset })}
              aria-label="Refresh bookings"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-600 bg-[#1E293B] px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center rounded-xl border border-slate-600 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
            >
              Live Site
            </Link>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-400/50 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-950/50"
            >
              <LogOut className="h-4 w-4" /> Logout
            </button>
          </div>
        </div>

        {/* Venue & business-date switchers */}
        {uniqueVenues.length > 0 && (
          <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label
                htmlFor="staff-venue-select"
                className="block text-[11px] font-semibold uppercase tracking-wide text-slate-300"
              >
                Assigned Venue
              </label>
              <select
                id="staff-venue-select"
                value={venueId}
                onChange={(e) => handleVenueChange(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-600 bg-[#1E293B] px-3 py-2 text-sm font-medium text-white outline-none focus:border-[#A3E635]"
              >
                {uniqueVenues.map((v) => (
                  <option key={v.venueId!} value={v.venueId!}>
                    {v.venueName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="staff-date-input"
                className="block text-[11px] font-semibold uppercase tracking-wide text-slate-300"
              >
                Business Date
              </label>
              <div className="mt-1 flex gap-2">
                <div className="relative flex-1">
                  <CalendarDays className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                  <input
                    id="staff-date-input"
                    type="date"
                    value={selectedDate}
                    onChange={(e) => handleDateChange(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-600 bg-[#1E293B] py-2 pl-9 pr-3 text-sm text-white outline-none focus:border-[#A3E635]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() =>
                    handleDateChange(getTodayDateInTimezone(activeTimezone))
                  }
                  className="min-h-[44px] rounded-xl border border-slate-600 bg-[#1E293B] px-3 text-xs font-bold text-[#A3E635] hover:bg-slate-700"
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => handleDateChange("")}
                  className="min-h-[44px] rounded-xl border border-slate-600 bg-[#1E293B] px-3 text-xs font-semibold text-slate-200 hover:bg-slate-700"
                >
                  All
                </button>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Initial loading / error / no venues */}
      {meLoading && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="h-20 animate-pulse rounded-2xl border border-slate-200 bg-white"
            />
          ))}
        </div>
      )}

      {meError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          <p className="font-bold">Could not load your staff profile</p>
          <p className="mt-1 text-xs">{meError}</p>
          <button
            type="button"
            onClick={() => void loadMe()}
            className="mt-3 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-rose-700 px-4 py-2 text-xs font-bold text-white hover:bg-rose-800"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Retry
          </button>
        </div>
      )}

      {!meLoading && !meError && uniqueVenues.length === 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950">
          <p className="font-bold">No active venue assignments</p>
          <p className="mt-1 text-xs">
            Contact your BookYourPlay Super Admin to assign a venue and staff
            permissions to your account.
          </p>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-lime-300 bg-lime-50 px-4 py-3 text-sm font-medium text-[#3F6212]"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="min-h-[36px] rounded-lg px-2 text-xs font-bold hover:bg-white/60"
          >
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadBookings({ silent: false, targetOffset: offset })}
            className="min-h-[44px] rounded-xl bg-rose-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-rose-800"
          >
            Retry
          </button>
        </div>
      )}

      {/* Permission-denied notice if assigned without bookings.view */}
      {!meLoading && venueId && !permissions.canViewBookings && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800"
        >
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-bold">Booking view permission missing</p>
            <p className="mt-1 text-xs">
              Your assignment for this venue does not grant{" "}
              <code className="font-semibold">bookings.view</code>. Contact your
              Super Admin if you need access to the booking queue.
            </p>
          </div>
        </div>
      )}

      {/* Operational KPI strip ONLY (never finance/revenue/commission) */}
      {venueId && permissions.canViewBookings && (
        <>
          <section
            aria-label="Operational booking counts"
            className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
          >
            <OpCard
              label="Pending Approval"
              value={counts.pendingApproval}
              sub="Current page"
              highlight={counts.pendingApproval > 0}
            />
            <OpCard
              label="Upcoming"
              value={counts.awaitingCheckIn}
              sub="Awaiting arrival"
            />
            <OpCard
              label="Checked In"
              value={counts.checkedIn}
              sub="Playing now"
            />
            <OpCard
              label="Completed"
              value={counts.completed}
              sub="Finished"
            />
            <OpCard
              label="No-Show / Cancelled"
              value={counts.noShowOrCancelled}
              sub="Closed"
            />
          </section>

          {/* Search & Status Filters */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <h2 className="font-display text-lg font-extrabold text-[#0F172A]">
                  Booking Queue ({total})
                </h2>
                <p className="text-xs text-slate-500">
                  {selectedDate
                    ? `Showing ${formatStaffDateLabel(selectedDate)} · Auto-refreshes every 15s`
                    : "Showing all dates · Auto-refreshes every 15s"}
                </p>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <form
                  onSubmit={handleSearchSubmit}
                  className="flex flex-1 gap-2 sm:flex-none"
                >
                  <div className="relative flex-1 sm:w-56">
                    <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
                    <input
                      type="text"
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder="Code, player, or phone"
                      aria-label="Search bookings"
                      className="min-h-[44px] w-full rounded-xl border border-slate-300 py-2 pl-9 pr-3 text-sm text-[#0F172A] outline-none focus:border-[#0F172A]"
                    />
                  </div>
                  <button
                    type="submit"
                    className="min-h-[44px] rounded-xl bg-[#0F172A] px-3.5 text-xs font-bold text-white hover:bg-[#1E293B]"
                  >
                    Search
                  </button>
                  {appliedSearch && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchInput("");
                        setAppliedSearch("");
                        setOffset(0);
                      }}
                      className="min-h-[44px] rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                    >
                      Clear
                    </button>
                  )}
                </form>

                <select
                  aria-label="Filter by booking status"
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value as StaffStatusFilter);
                    setOffset(0);
                  }}
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#0F172A]"
                >
                  {STAFF_STATUS_FILTER_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {loading && bookings.length === 0 ? (
              <div className="mt-4 space-y-3">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-24 animate-pulse rounded-xl border border-slate-100 bg-slate-50"
                  />
                ))}
              </div>
            ) : bookings.length === 0 ? (
              <div className="mt-4 rounded-xl border border-dashed border-slate-300 px-4 py-10 text-center text-sm text-slate-500">
                No bookings match the selected venue, date, and filters.
              </div>
            ) : (
              <>
                {/* Mobile Cards (< md) */}
                <div className="mt-4 space-y-3 md:hidden">
                  {bookings.map((b) => {
                    const statusMeta = getStaffBookingStatusMeta(b.status);
                    const tz = b.venueTimezone || activeTimezone;
                    const countdown = getStaffApprovalCountdown(b, nowMs);
                    const duePaise = computeExpectedRemainingPaise(b);
                    const allowApprove = isStaffBookingActionAllowed({
                      booking: b,
                      action: "approve",
                      permissions,
                      nowMs,
                    });
                    const allowReject = isStaffBookingActionAllowed({
                      booking: b,
                      action: "reject",
                      permissions,
                      nowMs,
                    });
                    const allowCheckIn = isStaffBookingActionAllowed({
                      booking: b,
                      action: "check-in",
                      permissions,
                      nowMs,
                    });
                    const allowNoShow = isStaffBookingActionAllowed({
                      booking: b,
                      action: "no-show",
                      permissions,
                      nowMs,
                    });
                    const allowComplete = isStaffBookingActionAllowed({
                      booking: b,
                      action: "complete",
                      permissions,
                      nowMs,
                    });

                    return (
                      <article
                        key={b.id}
                        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-mono text-xs font-extrabold text-[#0F172A]">
                              {b.bookingCode}
                            </p>
                            <p className="mt-0.5 truncate text-sm font-bold text-slate-900">
                              {b.customerName}
                            </p>
                            {b.customerPhone && (
                              <p className="text-xs text-slate-500">
                                {b.customerPhone}
                              </p>
                            )}
                          </div>
                          <span
                            className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${statusMeta.badgeClass}`}
                          >
                            {statusMeta.label}
                          </span>
                        </div>

                        <div className="mt-3 space-y-1 text-xs text-slate-700">
                          <p className="font-semibold">
                            {formatStaffDateLabel(b.businessDate)} ·{" "}
                            {formatSlotTimeRange(b.startAt, b.endAt, tz)}
                          </p>
                          <p className="text-slate-500">
                            {b.packageName ?? "Assigned package"} ·{" "}
                            {getStaffFeeStatusLabel(b.reservationFeeStatus)}
                          </p>
                          <p className="font-bold tabular-nums text-[#0F172A]">
                            {b.actualCollectedPaise !== null
                              ? `Collected ${formatPaiseInr(b.actualCollectedPaise)} (${b.collectionMethod ?? "PAID"})`
                              : `Due at ground: ${formatPaiseInr(duePaise)}`}
                          </p>
                          {countdown && (
                            <p
                              className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                                countdown.expired
                                  ? "text-rose-700"
                                  : countdown.urgent
                                    ? "text-amber-800"
                                    : "text-sky-800"
                              }`}
                            >
                              <Clock className="h-3.5 w-3.5" />
                              Approval: {countdown.label}
                            </p>
                          )}
                        </div>

                        {(allowApprove ||
                          allowReject ||
                          allowCheckIn ||
                          allowNoShow ||
                          allowComplete ||
                          (permissions.canApprove &&
                            b.status === "PENDING_APPROVAL" &&
                            countdown?.expired)) && (
                          <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                            {permissions.canApprove &&
                              b.status === "PENDING_APPROVAL" && (
                                <button
                                  type="button"
                                  disabled={!allowApprove}
                                  onClick={() => setApproveTarget(b)}
                                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#A3E635] px-3 text-xs font-bold text-[#0F172A] hover:bg-[#84CC16] disabled:opacity-50"
                                >
                                  <CheckCircle2 className="h-4 w-4" />
                                  {countdown?.expired ? "Expired" : "Approve"}
                                </button>
                              )}
                            {allowReject && (
                              <button
                                type="button"
                                onClick={() => setRejectTarget(b)}
                                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3 text-xs font-bold text-rose-700 hover:bg-rose-50"
                              >
                                <XCircle className="h-4 w-4" /> Decline
                              </button>
                            )}
                            {allowCheckIn && (
                              <button
                                type="button"
                                onClick={() => openCheckInModal(b.bookingCode)}
                                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#0F172A] px-3 text-xs font-bold text-[#A3E635] hover:bg-[#1E293B]"
                              >
                                <UserCheck className="h-4 w-4" /> Check In
                              </button>
                            )}
                            {allowNoShow && (
                              <button
                                type="button"
                                onClick={() => setNoShowTarget(b)}
                                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-bold text-rose-700 hover:bg-rose-100"
                              >
                                <Ban className="h-4 w-4" /> No-Show
                              </button>
                            )}
                            {allowComplete && (
                              <button
                                type="button"
                                onClick={() => setCompleteTarget(b)}
                                className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#A3E635] px-3 text-xs font-bold text-[#0F172A] hover:bg-[#84CC16]"
                              >
                                <Wallet className="h-4 w-4" /> Complete &amp; Collect
                              </button>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>

                {/* Desktop Table (>= md) */}
                <div className="mt-4 hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[780px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                        <th className="py-2.5 pr-3">Code / Package</th>
                        <th className="py-2.5 pr-3">Player</th>
                        <th className="py-2.5 pr-3">Slot</th>
                        <th className="py-2.5 pr-3">Status</th>
                        <th className="py-2.5 pr-3 text-right">Due / Collected</th>
                        <th className="py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {bookings.map((b) => {
                        const statusMeta = getStaffBookingStatusMeta(b.status);
                        const tz = b.venueTimezone || activeTimezone;
                        const countdown = getStaffApprovalCountdown(b, nowMs);
                        const duePaise = computeExpectedRemainingPaise(b);
                        const allowApprove = isStaffBookingActionAllowed({
                          booking: b,
                          action: "approve",
                          permissions,
                          nowMs,
                        });
                        const allowReject = isStaffBookingActionAllowed({
                          booking: b,
                          action: "reject",
                          permissions,
                          nowMs,
                        });
                        const allowCheckIn = isStaffBookingActionAllowed({
                          booking: b,
                          action: "check-in",
                          permissions,
                          nowMs,
                        });
                        const allowNoShow = isStaffBookingActionAllowed({
                          booking: b,
                          action: "no-show",
                          permissions,
                          nowMs,
                        });
                        const allowComplete = isStaffBookingActionAllowed({
                          booking: b,
                          action: "complete",
                          permissions,
                          nowMs,
                        });

                        return (
                          <tr key={b.id} className="align-top">
                            <td className="py-3 pr-3">
                              <p className="font-mono text-xs font-extrabold text-[#0F172A]">
                                {b.bookingCode}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {b.packageName ?? "—"}
                              </p>
                            </td>
                            <td className="py-3 pr-3">
                              <p className="font-semibold text-slate-900">
                                {b.customerName}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {b.customerPhone || "—"}
                              </p>
                            </td>
                            <td className="py-3 pr-3 text-xs text-slate-700">
                              <p className="font-semibold">
                                {formatStaffDateLabel(b.businessDate)}
                              </p>
                              <p>{formatSlotTimeRange(b.startAt, b.endAt, tz)}</p>
                            </td>
                            <td className="py-3 pr-3">
                              <span
                                className={`inline-block rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${statusMeta.badgeClass}`}
                              >
                                {statusMeta.label}
                              </span>
                              <p className="mt-1 text-[11px] text-slate-500">
                                {getStaffFeeStatusLabel(b.reservationFeeStatus)}
                              </p>
                              {countdown && (
                                <p
                                  className={`mt-0.5 inline-flex items-center gap-1 text-[11px] font-bold ${
                                    countdown.expired
                                      ? "text-rose-700"
                                      : countdown.urgent
                                        ? "text-amber-800"
                                        : "text-sky-800"
                                  }`}
                                >
                                  <Clock className="h-3 w-3" />
                                  {countdown.label}
                                </p>
                              )}
                            </td>
                            <td className="py-3 pr-3 text-right text-xs tabular-nums">
                              {b.actualCollectedPaise !== null ? (
                                <span className="font-bold text-emerald-700">
                                  {formatPaiseInr(b.actualCollectedPaise)} (
                                  {b.collectionMethod ?? "PAID"})
                                </span>
                              ) : (
                                <span className="font-semibold text-[#0F172A]">
                                  Due {formatPaiseInr(duePaise)}
                                </span>
                              )}
                            </td>
                            <td className="py-3 text-right">
                              <div className="inline-flex flex-wrap justify-end gap-1.5">
                                {permissions.canApprove &&
                                  b.status === "PENDING_APPROVAL" && (
                                    <button
                                      type="button"
                                      disabled={!allowApprove}
                                      onClick={() => setApproveTarget(b)}
                                      className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-[#A3E635] px-3 text-xs font-bold text-[#0F172A] hover:bg-[#84CC16] disabled:opacity-50"
                                    >
                                      <CheckCircle2 className="h-3.5 w-3.5" />
                                      {countdown?.expired ? "Expired" : "Approve"}
                                    </button>
                                  )}
                                {allowReject && (
                                  <button
                                    type="button"
                                    onClick={() => setRejectTarget(b)}
                                    className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-rose-300 bg-white px-3 text-xs font-bold text-rose-700 hover:bg-rose-50"
                                  >
                                    <XCircle className="h-3.5 w-3.5" /> Decline
                                  </button>
                                )}
                                {allowCheckIn && (
                                  <button
                                    type="button"
                                    onClick={() => openCheckInModal(b.bookingCode)}
                                    className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-[#0F172A] px-3 text-xs font-bold text-[#A3E635] hover:bg-[#1E293B]"
                                  >
                                    <UserCheck className="h-3.5 w-3.5" /> Check In
                                  </button>
                                )}
                                {allowNoShow && (
                                  <button
                                    type="button"
                                    onClick={() => setNoShowTarget(b)}
                                    className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-bold text-rose-700 hover:bg-rose-100"
                                  >
                                    <Ban className="h-3.5 w-3.5" /> No-Show
                                  </button>
                                )}
                                {allowComplete && (
                                  <button
                                    type="button"
                                    onClick={() => setCompleteTarget(b)}
                                    className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-[#A3E635] px-3 text-xs font-bold text-[#0F172A] hover:bg-[#84CC16]"
                                  >
                                    <Wallet className="h-3.5 w-3.5" /> Complete &amp; Collect
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Pagination */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4 text-xs text-slate-600">
                  <span className="tabular-nums">
                    Showing {offset + 1}–{offset + bookings.length} of {total}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={offset === 0 || loading}
                      onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <ChevronLeft className="h-4 w-4" /> Prev
                    </button>
                    <button
                      type="button"
                      disabled={!hasMore || loading}
                      onClick={() => setOffset(offset + PAGE_SIZE)}
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Next <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </>
            )}
          </section>
        </>
      )}

      {/* Accessible Modals (keyed so state resets cleanly per booking/session without effects) */}
      {qrOpen && (
        <QrCheckInModal
          key={qrInitialCode ?? "qr-camera"}
          open={qrOpen}
          canCheckIn={permissions.canCheckIn}
          initialBookingCode={qrInitialCode}
          onClose={() => {
            setQrOpen(false);
            setQrInitialCode(null);
          }}
          onCheckedIn={handleActionSuccess}
        />
      )}

      {approveTarget && (
        <ApproveBookingModal
          key={approveTarget.id}
          booking={approveTarget}
          venueTimezone={activeTimezone}
          onClose={() => setApproveTarget(null)}
          onSuccess={handleActionSuccess}
        />
      )}

      {rejectTarget && (
        <RejectBookingModal
          key={rejectTarget.id}
          booking={rejectTarget}
          venueTimezone={activeTimezone}
          onClose={() => setRejectTarget(null)}
          onSuccess={handleActionSuccess}
        />
      )}

      {completeTarget && (
        <CompleteCollectModal
          key={completeTarget.id}
          booking={completeTarget}
          venueTimezone={activeTimezone}
          onClose={() => setCompleteTarget(null)}
          onSuccess={handleActionSuccess}
        />
      )}

      {noShowTarget && (
        <NoShowBookingModal
          key={noShowTarget.id}
          booking={noShowTarget}
          venueTimezone={activeTimezone}
          onClose={() => setNoShowTarget(null)}
          onSuccess={handleActionSuccess}
        />
      )}
    </div>
  );
}

function OpCard({
  label,
  value,
  sub,
  highlight = false,
}: {
  label: string;
  value: number;
  sub: string;
  highlight?: boolean;
}) {
  return (
    <div
      className={`rounded-2xl border p-3.5 sm:p-4 ${
        highlight
          ? "border-amber-300 bg-amber-50"
          : "border-slate-200 bg-white"
      }`}
    >
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </p>
      <p className="mt-1 text-2xl font-extrabold tabular-nums text-[#0F172A]">
        {value}
      </p>
      <p className="mt-0.5 text-[11px] text-slate-500">{sub}</p>
    </div>
  );
}
