"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  RefreshCw,
  Search,
  UserCheck,
  Wallet,
  XCircle,
} from "lucide-react";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import {
  FEE_STATUS_LABEL,
  formatBookingDate,
  getStatusMeta,
} from "@/components/marketplace/bookings/bookingStatusMeta";
import {
  formatActionErrorMessage,
  formatPaiseInr,
  formatSlotTimeRange,
  getApprovalCountdown,
  parseRupeesToPaise,
  safeParseJson,
} from "./ownerUtils";
import type { OwnerBookingRow, OwnerPortalPermissions } from "./types";

interface BookingsTabProps {
  venueId: string;
  permissions: OwnerPortalPermissions;
  onDataChanged: () => void;
}

const PAGE_SIZE = 25;

export function BookingsTab({
  venueId,
  permissions,
  onDataChanged,
}: BookingsTabProps) {
  const [items, setItems] = useState<OwnerBookingRow[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);

  const [statusFilter, setStatusFilter] = useState("ALL");
  const [dateFilter, setDateFilter] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Accessible modal states (zero native alert/confirm/prompt)
  const [rejectTarget, setRejectTarget] = useState<OwnerBookingRow | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [cancelTarget, setCancelTarget] = useState<OwnerBookingRow | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [checkInTarget, setCheckInTarget] = useState<OwnerBookingRow | null>(null);
  const [collectTarget, setCollectTarget] = useState<OwnerBookingRow | null>(null);
  const [collectedRupees, setCollectedRupees] = useState("");
  const [collectionMethod, setCollectionMethod] = useState<
    "CASH" | "UPI" | "CARD" | "OTHER"
  >("UPI");
  const [varianceReason, setVarianceReason] = useState("");
  const [noShowTarget, setNoShowTarget] = useState<OwnerBookingRow | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const loadBookings = useCallback(async () => {
    if (!venueId) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        venueId,
        limit: String(PAGE_SIZE),
        offset: String(offset),
      });
      if (statusFilter !== "ALL") qs.set("status", statusFilter);
      if (dateFilter) qs.set("date", dateFilter);
      if (appliedSearch) qs.set("q", appliedSearch);

      const res = await fetch(`/api/owner/bookings?${qs.toString()}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load bookings.");
      setItems((data.items || []) as OwnerBookingRow[]);
      setTotal(Number(data.total ?? 0));
      setHasMore(Boolean(data.hasMore));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error loading bookings.");
    } finally {
      setLoading(false);
    }
  }, [venueId, offset, statusFilter, dateFilter, appliedSearch]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadBookings();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadBookings]);

  const pendingInbox = useMemo(
    () => items.filter((b) => b.status === "PENDING_APPROVAL"),
    [items]
  );

  async function submitApprove(b: OwnerBookingRow) {
    const countdown = getApprovalCountdown(b, nowMs);
    if (countdown?.expired || b.isApprovalExpired) {
      setError("Approval window has expired. This booking cannot be approved.");
      return;
    }
    setBusyId(b.id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/owner/bookings/${b.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = await safeParseJson(res);
      if (!res.ok) {
        setError(
          typeof data.error === "string"
            ? data.error
            : "Failed to approve booking."
        );
        return;
      }
      setNotice(`Approved ${b.bookingCode}. Customer has been notified.`);
      await loadBookings();
      onDataChanged();
    } catch (err) {
      setError(formatActionErrorMessage(err, "Failed to approve booking."));
    } finally {
      setBusyId(null);
    }
  }

  async function submitReject() {
    if (!rejectTarget) return;
    if (rejectReason.trim().length < 3) {
      setModalError("Enter a rejection reason (at least 3 characters).");
      return;
    }
    setBusyId(rejectTarget.id);
    setModalError(null);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/owner/bookings/${rejectTarget.id}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: rejectReason.trim() }),
      });
      const data = await safeParseJson(res);
      if (!res.ok) {
        setModalError(
          typeof data.error === "string"
            ? data.error
            : "Failed to reject booking."
        );
        return;
      }
      setNotice(
        `Rejected ${rejectTarget.bookingCode}. Any paid advance is queued for 100% refund.`
      );
      setRejectTarget(null);
      setRejectReason("");
      await loadBookings();
      onDataChanged();
    } catch (err) {
      setModalError(formatActionErrorMessage(err, "Failed to reject booking."));
    } finally {
      setBusyId(null);
    }
  }

  async function submitCancel() {
    if (!cancelTarget) return;
    if (cancelReason.trim().length < 3) {
      setModalError("Enter a cancellation reason (at least 3 characters).");
      return;
    }
    setBusyId(cancelTarget.id);
    setModalError(null);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/owner/bookings/${cancelTarget.id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: cancelReason.trim() }),
      });
      const data = await safeParseJson(res);
      if (!res.ok) {
        setModalError(
          typeof data.error === "string"
            ? data.error
            : "Failed to cancel booking."
        );
        return;
      }
      const refundPaise =
        typeof data.refundPaise === "number" ? data.refundPaise : 0;
      const refundNote =
        refundPaise > 0
          ? ` 100% refund (${formatPaiseInr(refundPaise)}) queued.`
          : "";
      setNotice(`Cancelled ${cancelTarget.bookingCode}.${refundNote}`);
      setCancelTarget(null);
      setCancelReason("");
      await loadBookings();
      onDataChanged();
    } catch (err) {
      setModalError(formatActionErrorMessage(err, "Failed to cancel booking."));
    } finally {
      setBusyId(null);
    }
  }

  async function submitCheckIn() {
    if (!checkInTarget) return;
    setBusyId(checkInTarget.id);
    setModalError(null);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/staff/bookings/${checkInTarget.id}/check-in`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        }
      );
      const data = await safeParseJson(res);
      if (!res.ok) {
        setModalError(
          typeof data.error === "string" ? data.error : "Check-in failed."
        );
        return;
      }
      setNotice(`Checked in ${checkInTarget.bookingCode}.`);
      setCheckInTarget(null);
      await loadBookings();
      onDataChanged();
    } catch (err) {
      setModalError(formatActionErrorMessage(err, "Check-in failed."));
    } finally {
      setBusyId(null);
    }
  }

  function openCollectModal(b: OwnerBookingRow) {
    setCollectTarget(b);
    setCollectedRupees(String((b.remainingDuePaise / 100).toFixed(b.remainingDuePaise % 100 === 0 ? 0 : 2)));
    setCollectionMethod("UPI");
    setVarianceReason("");
    setModalError(null);
  }

  async function submitCollect() {
    if (!collectTarget) return;
    const collectedPaise = parseRupeesToPaise(collectedRupees);
    if (collectedPaise === null) {
      setModalError("Enter a valid non-negative collected amount in ₹.");
      return;
    }
    const hasVariance = collectedPaise !== collectTarget.remainingDuePaise;
    if (hasVariance && varianceReason.trim().length < 3) {
      setModalError(
        "Variance reason is mandatory when collected amount differs from remaining due."
      );
      return;
    }
    setBusyId(collectTarget.id);
    setModalError(null);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/staff/bookings/${collectTarget.id}/complete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            actualCollectedPaise: collectedPaise,
            collectionMethod,
            varianceReason: hasVariance ? varianceReason.trim() : undefined,
          }),
        }
      );
      const data = await safeParseJson(res);
      if (!res.ok) {
        setModalError(
          typeof data.error === "string"
            ? data.error
            : "Could not complete booking."
        );
        return;
      }
      setNotice(
        `Completed ${collectTarget.bookingCode}. Digital receipt issued to customer.`
      );
      setCollectTarget(null);
      await loadBookings();
      onDataChanged();
    } catch (err) {
      setModalError(
        formatActionErrorMessage(err, "Could not complete booking.")
      );
    } finally {
      setBusyId(null);
    }
  }

  async function submitNoShow() {
    if (!noShowTarget) return;
    setBusyId(noShowTarget.id);
    setModalError(null);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/staff/bookings/${noShowTarget.id}/no-show`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        }
      );
      const data = await safeParseJson(res);
      if (!res.ok) {
        setModalError(
          typeof data.error === "string"
            ? data.error
            : "Could not mark booking as no-show."
        );
        return;
      }
      setNotice(`Marked ${noShowTarget.bookingCode} as NO_SHOW.`);
      setNoShowTarget(null);
      await loadBookings();
      onDataChanged();
    } catch (err) {
      setModalError(
        formatActionErrorMessage(err, "Could not mark booking as no-show.")
      );
    } finally {
      setBusyId(null);
    }
  }

  const collectVariance =
    collectTarget !== null &&
    parseRupeesToPaise(collectedRupees) !== null &&
    parseRupeesToPaise(collectedRupees) !== collectTarget.remainingDuePaise;

  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="rounded-xl border border-lime-300 bg-lime-50 px-4 py-3 text-sm font-medium text-[#3F6212]"
        >
          {notice}
        </div>
      )}

      {/* Approval Inbox */}
      {permissions.canApprove && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-extrabold text-[#0F172A]">
                Approval Inbox ({pendingInbox.length} on this page)
              </h2>
              <p className="text-xs text-slate-500">
                Manual approval required for every booking. Expired windows cannot be approved and trigger 100% refund.
              </p>
            </div>
          </div>

          {pendingInbox.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">
              No pending approval requests in the current view.
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              {pendingInbox.map((b) => {
                const countdown = getApprovalCountdown(b, nowMs);
                const isExpired = Boolean(countdown?.expired || b.isApprovalExpired);
                return (
                  <div
                    key={b.id}
                    className={`flex flex-wrap items-center justify-between gap-4 rounded-xl border p-4 ${
                      isExpired
                        ? "border-rose-200 bg-rose-50/70"
                        : countdown?.urgent
                          ? "border-amber-300 bg-amber-50/70"
                          : "border-sky-200 bg-sky-50/60"
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#0F172A]">
                          {b.bookingCode}
                        </span>
                        <span className="font-bold text-[#0F172A]">
                          {b.customerName}
                        </span>
                        {b.packageName && (
                          <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 border border-slate-200">
                            {b.packageName}
                          </span>
                        )}
                        {countdown && (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums ${
                              isExpired
                                ? "bg-rose-600 text-white"
                                : countdown.urgent
                                  ? "bg-amber-400 text-[#0F172A]"
                                  : "bg-sky-200 text-sky-950"
                            }`}
                          >
                            <Clock className="h-3 w-3" />
                            {isExpired ? "Window expired" : `Expires in ${countdown.label}`}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-700">
                        {formatBookingDate(b.businessDate)} ·{" "}
                        {formatSlotTimeRange(b.startAt, b.endAt, b.venueTimezone)} · Total{" "}
                        <strong className="tabular-nums">{formatPaiseInr(b.totalPaise)}</strong>{" "}
                        · Advance{" "}
                        <strong className="tabular-nums">
                          {formatPaiseInr(b.reservationFeePaise)}
                        </strong>{" "}
                        ({FEE_STATUS_LABEL[b.reservationFeeStatus] ?? b.reservationFeeStatus}) · Due{" "}
                        <strong className="tabular-nums">
                          {formatPaiseInr(b.remainingDuePaise)}
                        </strong>
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busyId === b.id || isExpired}
                        onClick={() => void submitApprove(b)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#A3E635] px-4 py-2 text-xs font-extrabold text-[#0F172A] hover:bg-[#84CC16] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        {isExpired ? "Expired" : "Approve"}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === b.id}
                        onClick={() => {
                          setRejectTarget(b);
                          setRejectReason("");
                          setModalError(null);
                        }}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-4 py-2 text-xs font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                      >
                        <XCircle className="h-4 w-4" /> Reject
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Filtered & Paginated Bookings Table */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-extrabold text-[#0F172A]">
              Bookings Log ({total})
            </h2>
            <p className="text-xs text-slate-500">
              Server-filtered and paginated (max 25 per page).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <form
              className="flex items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                setOffset(0);
                setAppliedSearch(searchInput.trim());
              }}
            >
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Code, name, or phone"
                  aria-label="Search bookings"
                  className="min-h-[38px] rounded-xl border border-slate-300 py-1.5 pl-8 pr-3 text-xs outline-none focus:border-[#0F172A]"
                />
              </div>
              <button
                type="submit"
                className="min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Search
              </button>
            </form>
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => {
                setOffset(0);
                setDateFilter(e.target.value);
              }}
              aria-label="Filter by date"
              className="min-h-[38px] rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <select
              value={statusFilter}
              onChange={(e) => {
                setOffset(0);
                setStatusFilter(e.target.value);
              }}
              aria-label="Filter by booking status"
              className="min-h-[38px] rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs"
            >
              <option value="ALL">All Statuses</option>
              <option value="PENDING_APPROVAL">Pending Approval</option>
              <option value="APPROVED">Approved</option>
              <option value="ATTENDANCE_CONFIRMED">Attendance Confirmed</option>
              <option value="CHECKED_IN">Checked In</option>
              <option value="COMPLETED">Completed</option>
              <option value="CANCELLED_BY_VENUE">Cancelled by Venue</option>
              <option value="CANCELLED_BY_CUSTOMER">Cancelled by Customer</option>
              <option value="REJECTED">Rejected</option>
              <option value="APPROVAL_EXPIRED">Approval Expired</option>
              <option value="NO_SHOW">No Show</option>
            </select>
            <button
              type="button"
              onClick={() => void loadBookings()}
              aria-label="Refresh bookings"
              className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                <th className="py-2 pr-3">Booking</th>
                <th className="py-2 pr-3">Player</th>
                <th className="py-2 pr-3">Slot</th>
                <th className="py-2 pr-3">Status &amp; Flags</th>
                <th className="py-2 pr-3 text-right">Total</th>
                <th className="py-2 pr-3 text-right">Balance / Collected</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((b) => {
                const meta = getStatusMeta(b.status);
                const canCheckIn =
                  permissions.canCheckIn &&
                  (b.status === "APPROVED" || b.status === "ATTENDANCE_CONFIRMED");
                const canNoShow =
                  permissions.canMarkNoShow &&
                  (b.status === "APPROVED" || b.status === "ATTENDANCE_CONFIRMED");
                const canCollect =
                  permissions.canCollect && b.status === "CHECKED_IN";
                const canVenueCancel =
                  permissions.canManageBookings &&
                  ["PENDING_APPROVAL", "APPROVED", "ATTENDANCE_CONFIRMED"].includes(
                    b.status
                  );
                return (
                  <tr key={b.id}>
                    <td className="py-3 pr-3 align-top">
                      <p className="font-mono text-xs font-bold text-[#0F172A]">
                        {b.bookingCode}
                      </p>
                      {b.packageName && (
                        <p className="text-[11px] text-slate-500">{b.packageName}</p>
                      )}
                    </td>
                    <td className="py-3 pr-3 align-top">
                      <p className="font-medium text-[#0F172A]">{b.customerName}</p>
                      <p className="text-[11px] text-slate-500">
                        {b.customerPhone || "—"}
                      </p>
                    </td>
                    <td className="py-3 pr-3 align-top text-xs text-slate-700">
                      <p className="font-semibold">{formatBookingDate(b.businessDate)}</p>
                      <p>{formatSlotTimeRange(b.startAt, b.endAt, b.venueTimezone)}</p>
                    </td>
                    <td className="py-3 pr-3 align-top">
                      <div className="flex flex-wrap gap-1">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${meta.badgeClass}`}
                        >
                          {meta.label}
                        </span>
                        <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                          {FEE_STATUS_LABEL[b.reservationFeeStatus] ??
                            b.reservationFeeStatus}
                        </span>
                        {b.hasOpenDispute && (
                          <span className="rounded-full border border-rose-300 bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-800">
                            Dispute Open
                          </span>
                        )}
                        {b.hasReceipt && b.receiptAckStatus && (
                          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                            Receipt: {b.receiptAckStatus}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 pr-3 text-right align-top font-semibold tabular-nums text-[#0F172A]">
                      {formatPaiseInr(b.totalPaise)}
                    </td>
                    <td className="py-3 pr-3 text-right align-top text-xs tabular-nums">
                      {b.actualCollectedPaise !== null ? (
                        <span className="font-bold text-emerald-700">
                          {formatPaiseInr(b.actualCollectedPaise)} (
                          {b.collectionMethod ?? "PAID"})
                        </span>
                      ) : (
                        <span className="text-slate-600">
                          Due {formatPaiseInr(b.remainingDuePaise)}
                        </span>
                      )}
                    </td>
                    <td className="py-3 text-right align-top">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {canCheckIn && (
                          <button
                            type="button"
                            disabled={busyId === b.id}
                            onClick={() => {
                              setCheckInTarget(b);
                              setModalError(null);
                            }}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#0F172A] px-2.5 py-1 text-[11px] font-bold text-[#A3E635]"
                          >
                            <UserCheck className="h-3 w-3" /> Check In
                          </button>
                        )}
                        {canCollect && (
                          <button
                            type="button"
                            disabled={busyId === b.id}
                            onClick={() => openCollectModal(b)}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-bold text-white"
                          >
                            <Wallet className="h-3 w-3" /> Complete
                          </button>
                        )}
                        {canNoShow && (
                          <button
                            type="button"
                            disabled={busyId === b.id}
                            onClick={() => {
                              setNoShowTarget(b);
                              setModalError(null);
                            }}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-orange-200 bg-orange-50 px-2.5 py-1 text-[11px] font-semibold text-orange-800"
                          >
                            <Ban className="h-3 w-3" /> No Show
                          </button>
                        )}
                        {canVenueCancel && (
                          <button
                            type="button"
                            disabled={busyId === b.id}
                            onClick={() => {
                              setCancelTarget(b);
                              setCancelReason("");
                              setModalError(null);
                            }}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {items.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-slate-500">
                    {loading
                      ? "Loading bookings..."
                      : "No bookings match the current filters."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Controls */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
          <span>
            Showing {total === 0 ? 0 : offset + 1}–{Math.min(offset + items.length, total)} of{" "}
            {total}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={offset === 0 || loading}
              onClick={() => setOffset((p) => Math.max(0, p - PAGE_SIZE))}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 px-3 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Prev
            </button>
            <button
              type="button"
              disabled={!hasMore || loading}
              onClick={() => setOffset((p) => p + PAGE_SIZE)}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 px-3 py-1 font-semibold hover:bg-slate-50 disabled:opacity-40"
            >
              Next <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* Reject Modal */}
      <ConfirmDialog
        open={Boolean(rejectTarget)}
        title={`Reject ${rejectTarget?.bookingCode ?? ""}?`}
        description="Rejecting releases the locked slot and queues a 100% refund for any paid reservation fee."
        confirmLabel="Reject Booking"
        cancelLabel="Back"
        tone="danger"
        busy={Boolean(rejectTarget && busyId === rejectTarget.id)}
        confirmDisabled={rejectReason.trim().length < 3}
        onConfirm={() => void submitReject()}
        onCancel={() => {
          setRejectTarget(null);
          setModalError(null);
        }}
      >
        <div className="space-y-2">
          <label
            htmlFor="owner-reject-reason"
            className="block text-xs font-semibold text-slate-700"
          >
            Rejection reason (min 3 characters)
          </label>
          <textarea
            id="owner-reject-reason"
            rows={3}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="e.g. Slot reserved for tournament maintenance"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#0F172A]"
          />
          {modalError && <p className="text-xs font-medium text-rose-700">{modalError}</p>}
        </div>
      </ConfirmDialog>

      {/* Venue Cancellation Modal */}
      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title={`Cancel ${cancelTarget?.bookingCode ?? ""} by Venue?`}
        description="This releases all resource allocations and atomically queues a 100% reservation-fee refund if already paid."
        confirmLabel="Confirm Cancellation"
        cancelLabel="Keep Booking"
        tone="danger"
        busy={Boolean(cancelTarget && busyId === cancelTarget.id)}
        confirmDisabled={cancelReason.trim().length < 3}
        onConfirm={() => void submitCancel()}
        onCancel={() => {
          setCancelTarget(null);
          setModalError(null);
        }}
      >
        <div className="space-y-2">
          <label
            htmlFor="owner-cancel-reason"
            className="block text-xs font-semibold text-slate-700"
          >
            Cancellation reason (min 3 characters)
          </label>
          <textarea
            id="owner-cancel-reason"
            rows={3}
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            placeholder="e.g. Floodlight outage on Pitch 1"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#0F172A]"
          />
          {modalError && <p className="text-xs font-medium text-rose-700">{modalError}</p>}
        </div>
      </ConfirmDialog>

      {/* Check-In Confirm Dialog */}
      <ConfirmDialog
        open={Boolean(checkInTarget)}
        title={`Check in ${checkInTarget?.bookingCode ?? ""}?`}
        description={`Confirm arrival for ${checkInTarget?.customerName ?? "player"}.`}
        confirmLabel="Confirm Check-In"
        cancelLabel="Cancel"
        busy={Boolean(checkInTarget && busyId === checkInTarget.id)}
        onConfirm={() => void submitCheckIn()}
        onCancel={() => {
          setCheckInTarget(null);
          setModalError(null);
        }}
      >
        {modalError && <p className="text-xs font-medium text-rose-700">{modalError}</p>}
      </ConfirmDialog>

      {/* Complete & Collect Modal */}
      <Modal
        open={Boolean(collectTarget)}
        onClose={() => {
          if (collectTarget && busyId === collectTarget.id) return;
          setCollectTarget(null);
          setModalError(null);
        }}
        title={`Complete & Collect · ${collectTarget?.bookingCode ?? ""}`}
        description={
          collectTarget
            ? `Remaining due at venue: ${formatPaiseInr(collectTarget.remainingDuePaise)}. Commission (2%) is computed from actual collected amount.`
            : undefined
        }
      >
        <div className="space-y-4">
          <div>
            <label
              htmlFor="owner-collect-amount"
              className="block text-xs font-semibold text-slate-700"
            >
              Actual amount collected (₹)
            </label>
            <input
              id="owner-collect-amount"
              type="number"
              min="0"
              step="0.01"
              value={collectedRupees}
              onChange={(e) => setCollectedRupees(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums outline-none focus:border-[#0F172A]"
            />
          </div>
          <div>
            <label
              htmlFor="owner-collect-method"
              className="block text-xs font-semibold text-slate-700"
            >
              Collection method
            </label>
            <select
              id="owner-collect-method"
              value={collectionMethod}
              onChange={(e) =>
                setCollectionMethod(
                  e.target.value as "CASH" | "UPI" | "CARD" | "OTHER"
                )
              }
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#0F172A]"
            >
              <option value="UPI">UPI</option>
              <option value="CASH">CASH</option>
              <option value="CARD">CARD</option>
              <option value="OTHER">OTHER</option>
            </select>
          </div>
          {collectVariance && (
            <div>
              <label
                htmlFor="owner-variance-reason"
                className="block text-xs font-semibold text-amber-900"
              >
                Mandatory variance reason (collected differs from remaining due)
              </label>
              <textarea
                id="owner-variance-reason"
                rows={2}
                value={varianceReason}
                onChange={(e) => setVarianceReason(e.target.value)}
                placeholder="Explain discount, waiver, or extra charge"
                className="mt-1 w-full rounded-xl border border-amber-300 bg-amber-50/40 px-3 py-2 text-sm outline-none focus:border-amber-700"
              />
            </div>
          )}
          {modalError && (
            <p className="text-xs font-medium text-rose-700">{modalError}</p>
          )}
          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={Boolean(collectTarget && busyId === collectTarget.id)}
              onClick={() => {
                setCollectTarget(null);
                setModalError(null);
              }}
              className="min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={Boolean(collectTarget && busyId === collectTarget.id)}
              onClick={() => void submitCollect()}
              className="min-h-[44px] rounded-xl bg-[#A3E635] px-4 py-2 text-sm font-extrabold text-[#0F172A] hover:bg-[#84CC16] disabled:opacity-50"
            >
              {collectTarget && busyId === collectTarget.id
                ? "Saving..."
                : "Complete & Issue Receipt"}
            </button>
          </div>
        </div>
      </Modal>

      {/* No-Show Confirm Dialog */}
      <ConfirmDialog
        open={Boolean(noShowTarget)}
        title={`Mark ${noShowTarget?.bookingCode ?? ""} as NO_SHOW?`}
        description="This releases the booking as a no-show and records any applicable attendance warning."
        confirmLabel="Mark No-Show"
        cancelLabel="Cancel"
        tone="danger"
        busy={Boolean(noShowTarget && busyId === noShowTarget.id)}
        onConfirm={() => void submitNoShow()}
        onCancel={() => {
          setNoShowTarget(null);
          setModalError(null);
        }}
      >
        {modalError && <p className="text-xs font-medium text-rose-700">{modalError}</p>}
      </ConfirmDialog>
    </div>
  );
}
