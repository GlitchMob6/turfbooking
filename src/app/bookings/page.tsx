"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  QrCode,
  ReceiptText,
  RefreshCw,
  Star,
} from "lucide-react";
import { formatINR } from "@/lib/utils";
import {
  MobileLoginModal,
  type ClientUser,
} from "@/components/auth/MobileLoginModal";
import { BytHeader } from "@/components/marketplace/BytHeader";
import { ConfirmDialog } from "@/components/ui/Modal";
import { QrPassModal } from "@/components/marketplace/bookings/QrPassModal";
import {
  DisputeModal,
  ReceiptModal,
  ReviewModal,
} from "@/components/marketplace/bookings/ReceiptAndDisputeModals";
import {
  DISPUTE_STATUS_LABEL,
  FEE_STATUS_LABEL,
  canShowQrPass,
  filterBookingsByTab,
  formatBookingDate,
  formatBookingTime,
  formatCancelTierSummary,
  formatRemainingDuration,
  getBookingTab,
  getCountdownTarget,
  getStatusMeta,
  isBookingReviewEligible,
  shouldShowReportIssueButton,
  type BookingTab,
  type CustomerBookingItem,
} from "@/components/marketplace/bookings/bookingStatusMeta";

interface LegacyBooking {
  id: string;
  bookingCode: string;
  turfName: string;
  groundCodes: string[];
  businessDate: string;
  startAt: string;
  endAt: string;
  durationMinutes: number;
  status: string;
  totalPaise: number;
}

const TABS: Array<{ id: BookingTab; label: string }> = [
  { id: "upcoming", label: "Upcoming" },
  { id: "completed", label: "Completed" },
  { id: "past", label: "Cancelled & Past" },
];

export default function MyBookingsPage() {
  const [user, setUser] = useState<ClientUser | null | undefined>(undefined);
  const [mktBookings, setMktBookings] = useState<CustomerBookingItem[]>([]);
  const [legacyBookings, setLegacyBookings] = useState<LegacyBooking[]>([]);
  const [activeTab, setActiveTab] = useState<BookingTab>("upcoming");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const expiredReloadedRef = useRef<Set<string>>(new Set());

  const [message, setMessage] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // Accessible modals (zero native confirm/alert/prompt)
  const [cancelTarget, setCancelTarget] = useState<CustomerBookingItem | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [qrTarget, setQrTarget] = useState<CustomerBookingItem | null>(null);
  const [receiptTarget, setReceiptTarget] = useState<CustomerBookingItem | null>(null);
  const [disputeTarget, setDisputeTarget] = useState<CustomerBookingItem | null>(null);
  const [reviewTarget, setReviewTarget] = useState<CustomerBookingItem | null>(null);

  const loadData = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (!silent) setLoading(true);
    setLoadError(null);
    try {
      const meRes = await fetch("/api/auth/me", { cache: "no-store" });
      if (!meRes.ok) {
        throw new Error("Could not verify your session. Please retry.");
      }
      const meData = await meRes.json();
      setUser(meData.user || null);
      if (meData.user) {
        const [mRes, lRes] = await Promise.all([
          fetch("/api/marketplace/bookings?page=1&limit=100", {
            cache: "no-store",
          }),
          fetch("/api/bookings", { cache: "no-store" }),
        ]);
        if (!mRes.ok) {
          const errBody = await mRes.json().catch(() => null);
          throw new Error(
            (errBody as { error?: string } | null)?.error ||
              "Could not load your bookings. Please retry."
          );
        }
        const mItems = ((await mRes.json()).items || []) as CustomerBookingItem[];
        setMktBookings(mItems);
        setPage(1);
        setHasMore(mItems.length === 100);
        // Legacy routes return 410 in production (Decision #5) — hide silently.
        if (lRes.ok) {
          setLegacyBookings((await lRes.json()).bookings || []);
        } else {
          setLegacyBookings([]);
        }
      } else {
        setMktBookings([]);
        setLegacyBookings([]);
        setPage(1);
        setHasMore(false);
      }
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Could not load bookings."
      );
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  async function loadMoreBookings() {
    const nextPage = page + 1;
    setLoadingMore(true);
    setLoadError(null);
    try {
      const res = await fetch(
        `/api/marketplace/bookings?page=${nextPage}&limit=100`,
        { cache: "no-store" }
      );
      if (!res.ok) {
        const errBody = await res.json().catch(() => null);
        throw new Error(
          (errBody as { error?: string } | null)?.error ||
            "Could not load more bookings."
        );
      }
      const nextItems = ((await res.json()).items || []) as CustomerBookingItem[];
      setMktBookings((prev) => {
        const seen = new Set(prev.map((b) => b.id));
        return [...prev, ...nextItems.filter((b) => !seen.has(b.id))];
      });
      setPage(nextPage);
      setHasMore(nextItems.length === 100);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Could not load more bookings."
      );
    } finally {
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadData]);

  // Ticking 1s clock only while there are active upcoming countdowns.
  const hasCountdowns = useMemo(
    () => mktBookings.some((b) => getCountdownTarget(b, nowMs) !== null),
    [mktBookings, nowMs]
  );

  useEffect(() => {
    if (!hasCountdowns) return;
    const id = window.setInterval(() => {
      const next = Date.now();
      setNowMs(next);
      for (const b of mktBookings) {
        const cd = getCountdownTarget(b, next);
        if (
          cd &&
          cd.targetMs <= next &&
          !expiredReloadedRef.current.has(`${b.id}:${b.status}`)
        ) {
          expiredReloadedRef.current.add(`${b.id}:${b.status}`);
          void loadData({ silent: true });
        }
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [hasCountdowns, mktBookings, loadData]);

  const tabCounts = useMemo(() => {
    const counts: Record<BookingTab, number> = {
      upcoming: 0,
      completed: 0,
      past: 0,
    };
    for (const b of mktBookings) counts[getBookingTab(b.status)] += 1;
    return counts;
  }, [mktBookings]);

  const visibleBookings = useMemo(
    () => filterBookingsByTab(mktBookings, activeTab),
    [mktBookings, activeTab]
  );

  async function confirmCancelBooking() {
    if (!cancelTarget) return;
    const b = cancelTarget;
    setBusyId(b.id);
    setMessage(null);
    try {
      const res = await fetch(`/api/marketplace/bookings/${b.id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: cancelReason.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Cancellation failed");
      setCancelTarget(null);
      setCancelReason("");
      setMessage({
        type: "ok",
        text:
          data.refundPaise > 0
            ? `Cancelled ${b.bookingCode} (${data.refundPercent}% refund: ${formatINR(data.refundPaise)}).`
            : `Cancelled ${b.bookingCode}.`,
      });
      await loadData();
    } catch (err) {
      setMessage({
        type: "err",
        text: err instanceof Error ? err.message : "Could not cancel",
      });
      setCancelTarget(null);
    } finally {
      setBusyId(null);
    }
  }

  async function verifyPayment(b: CustomerBookingItem) {
    setBusyId(b.id);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/marketplace/bookings/${b.id}/verify-payment`,
        { method: "POST" }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not verify payment");
      if (data.paid) {
        setMessage({
          type: "ok",
          text: `Payment verified for ${b.bookingCode}. Now awaiting manual venue approval.`,
        });
      } else {
        setMessage({
          type: "err",
          text: `Payment not captured yet for ${b.bookingCode}. Resume checkout or cancel to release the slot.`,
        });
      }
      await loadData();
    } catch (err) {
      setMessage({
        type: "err",
        text: err instanceof Error ? err.message : "Payment check failed",
      });
    } finally {
      setBusyId(null);
    }
  }

  async function confirmAttendance(b: CustomerBookingItem) {
    setBusyId(b.id);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/marketplace/bookings/${b.id}/confirm-attendance`,
        { method: "POST" }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not confirm attendance");
      setMessage({
        type: "ok",
        text: `Attendance confirmed for ${b.bookingCode}.`,
      });
      await loadData();
    } catch (err) {
      setMessage({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to confirm",
      });
    } finally {
      setBusyId(null);
    }
  }

  function buildResumeCheckoutHref(b: CustomerBookingItem): string {
    return `/checkout?bookingId=${encodeURIComponent(b.id)}`;
  }

  return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <BytHeader />
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-[#0F172A]"
        >
          <ArrowLeft className="h-4 w-4" /> Back to venues
        </Link>
        <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-extrabold text-[#0F172A]">
              My Bookings
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Track manual venue approvals, show your QR pass, verify receipts, and manage cancellations.
            </p>
          </div>
          {user && (
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadData()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
          )}
        </div>

        {message && (
          <div
            role="status"
            className={`mt-4 flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
              message.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-700"
            }`}
          >
            {message.type === "ok" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{message.text}</span>
          </div>
        )}

        {loadError && (
          <div
            role="alert"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
          >
            <span className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {loadError}
            </span>
            <button
              type="button"
              onClick={() => void loadData()}
              className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-bold text-white"
            >
              Retry
            </button>
          </div>
        )}

        {loading ? (
          <div className="mt-6 space-y-3" aria-busy="true" aria-label="Loading bookings">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-28 animate-pulse rounded-2xl border border-slate-200 bg-white"
              />
            ))}
          </div>
        ) : !user ? (
          <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-10 text-center">
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              Sign in to view your bookings
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Sign in with Google to view your booking requests, QR passes, and receipts.
            </p>
            <button
              type="button"
              onClick={() => setLoginOpen(true)}
              className="mt-5 min-h-[44px] rounded-xl bg-[#A3E635] px-5 py-2.5 text-sm font-bold text-[#0F172A]"
            >
              Sign in with Google
            </button>
          </div>
        ) : mktBookings.length === 0 && legacyBookings.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-10 text-center">
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              No bookings yet
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Browse available cricket grounds and pick your next slot.
            </p>
            <Link
              href="/"
              className="mt-5 inline-flex min-h-[44px] items-center rounded-xl bg-[#A3E635] px-5 py-2.5 text-sm font-bold text-[#0F172A]"
            >
              Discover Venues
            </Link>
          </div>
        ) : (
          <>
            <div
              role="tablist"
              aria-label="Booking categories"
              className="mt-6 flex gap-2 overflow-x-auto pb-1"
            >
              {TABS.map((tab) => {
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl border px-4 py-2 text-sm font-bold transition ${
                      selected
                        ? "border-[#0F172A] bg-[#0F172A] text-[#A3E635]"
                        : "border-slate-200 bg-white text-slate-700 hover:border-slate-400"
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] tabular-nums ${
                        selected
                          ? "bg-white/15 text-white"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {tabCounts[tab.id]}
                    </span>
                  </button>
                );
              })}
            </div>

            {visibleBookings.length === 0 ? (
              <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
                No {activeTab === "past" ? "cancelled or past" : activeTab} bookings right now.
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                {visibleBookings.map((b) => {
                  const meta = getStatusMeta(b.status);
                  const feeLabel =
                    FEE_STATUS_LABEL[b.reservationFeeStatus] ?? b.reservationFeeStatus;
                  const disputeLabel =
                    DISPUTE_STATUS_LABEL[b.disputeStatus] ?? "";
                  const countdown = getCountdownTarget(b, nowMs);
                  const canCancel = [
                    "PENDING_PAYMENT",
                    "PENDING_APPROVAL",
                    "APPROVED",
                    "ATTENDANCE_CONFIRMED",
                  ].includes(b.status);
                  const feePaid =
                    b.reservationFeeStatus === "PAID" ? b.reservationFeePaise : 0;

                  return (
                    <article
                      key={b.id}
                      className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-sm font-extrabold text-[#0F172A]">
                              {b.bookingCode}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${meta.badgeClass}`}
                            >
                              {meta.label}
                            </span>
                            <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                              {feeLabel}
                            </span>
                            {disputeLabel && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                                <AlertTriangle className="h-3 w-3" />
                                {disputeLabel}
                              </span>
                            )}
                          </div>

                          {b.venueName && (
                            <p className="mt-2 font-display text-base font-bold text-[#0F172A]">
                              {b.venueSlug ? (
                                <Link
                                  href={`/venues/${b.venueSlug}`}
                                  className="hover:text-[#3F6212] hover:underline"
                                >
                                  {b.venueName}
                                </Link>
                              ) : (
                                b.venueName
                              )}
                              {b.packageName && (
                                <span className="ml-2 text-xs font-medium text-slate-500">
                                  · {b.packageName}
                                </span>
                              )}
                            </p>
                          )}

                          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                            <span className="flex items-center gap-1">
                              <Calendar className="h-3.5 w-3.5 text-[#4D7C0F]" />
                              {formatBookingDate(b.businessDate)}
                            </span>
                            <span className="flex items-center gap-1 tabular-nums">
                              <Clock className="h-3.5 w-3.5 text-[#4D7C0F]" />
                              {formatBookingTime(b.startAt, b.venueTimezone)} to{" "}
                              {formatBookingTime(b.endAt, b.venueTimezone)}
                            </span>
                          </div>

                          <p className="mt-1.5 text-xs text-slate-600 tabular-nums">
                            Total {formatINR(b.totalPaise)} · Fee paid{" "}
                            {formatINR(feePaid)} · Remaining due{" "}
                            <strong className="text-[#0F172A]">
                              {formatINR(b.remainingDuePaise)}
                            </strong>
                          </p>

                          {meta.hint && (
                            <p className="mt-1 text-[11px] text-slate-500">
                              {meta.hint}
                            </p>
                          )}

                          {b.rejectedReason && (
                            <p className="mt-1 text-xs text-rose-700">
                              Venue note: {b.rejectedReason}
                            </p>
                          )}

                          {b.cancelledReason && (
                            <p className="mt-1 text-xs text-slate-600">
                              Reason: {b.cancelledReason}
                            </p>
                          )}

                          {countdown && (
                            <p
                              className={`mt-2 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold tabular-nums ${
                                countdown.urgent
                                  ? "border-rose-200 bg-rose-50 text-rose-800"
                                  : "border-amber-200 bg-amber-50 text-amber-900"
                              }`}
                            >
                              <Clock className="h-3.5 w-3.5" />
                              {countdown.label}:{" "}
                              {formatRemainingDuration(countdown.targetMs - nowMs)}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap gap-2">
                          {b.status === "PENDING_PAYMENT" && (
                            <>
                              <Link
                                href={buildResumeCheckoutHref(b)}
                                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#A3E635] px-3 py-1.5 text-xs font-bold text-[#0F172A] hover:bg-[#84CC16]"
                              >
                                <CreditCard className="h-3.5 w-3.5" />
                                Resume Checkout
                              </Link>
                              <button
                                type="button"
                                disabled={busyId === b.id}
                                onClick={() => void verifyPayment(b)}
                                className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                              >
                                Verify Payment
                              </button>
                            </>
                          )}

                          {b.status === "APPROVED" && (
                            <button
                              type="button"
                              disabled={busyId === b.id}
                              onClick={() => void confirmAttendance(b)}
                              className="min-h-[40px] rounded-xl bg-[#A3E635] px-3 py-1.5 text-xs font-bold text-[#0F172A] hover:bg-[#84CC16] disabled:opacity-50"
                            >
                              Confirm Attendance
                            </button>
                          )}

                          {canShowQrPass(b) && (
                            <button
                              type="button"
                              onClick={() => setQrTarget(b)}
                              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#0F172A] bg-[#0F172A] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#1E293B]"
                            >
                              <QrCode className="h-3.5 w-3.5 text-[#A3E635]" />
                              {b.status === "CHECKED_IN"
                                ? "View Used Pass"
                                : "Show QR Pass"}
                            </button>
                          )}

                          {b.hasReceipt && (
                            <button
                              type="button"
                              onClick={() => setReceiptTarget(b)}
                              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-slate-50"
                            >
                              <ReceiptText className="h-3.5 w-3.5 text-[#4D7C0F]" />
                              {b.receiptAckStatus === "PENDING"
                                ? "Review Receipt"
                                : "View Receipt"}
                            </button>
                          )}

                          {isBookingReviewEligible(b) && (
                            <button
                              type="button"
                              onClick={() => setReviewTarget(b)}
                              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#A3E635] px-3 py-1.5 text-xs font-bold text-[#0F172A] hover:bg-[#84CC16]"
                            >
                              <Star className="h-3.5 w-3.5" />
                              Rate Your Play
                            </button>
                          )}

                          {b.hasReview && (
                            <span className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-lime-200 bg-lime-50 px-3 py-1.5 text-xs font-semibold text-[#3F6212]">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Reviewed
                            </span>
                          )}

                          {shouldShowReportIssueButton(b) && (
                            <button
                              type="button"
                              onClick={() => setDisputeTarget(b)}
                              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                            >
                              <AlertTriangle className="h-3.5 w-3.5" />
                              {b.openDisputeId || b.disputeStatus !== "NONE"
                                ? "View Dispute"
                                : "Report Issue"}
                            </button>
                          )}

                          {canCancel && (
                            <button
                              type="button"
                              disabled={busyId === b.id}
                              onClick={() => {
                                setCancelReason("");
                                setCancelTarget(b);
                              }}
                              className="min-h-[40px] rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                            >
                              {b.status === "PENDING_APPROVAL"
                                ? "Cancel (100% Refund)"
                                : "Cancel"}
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {hasMore && (
              <div className="mt-5 flex justify-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadMoreBookings()}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2 text-sm font-bold text-[#0F172A] hover:bg-slate-50 disabled:opacity-50"
                >
                  {loadingMore ? "Loading…" : "Load more bookings"}
                </button>
              </div>
            )}

            {legacyBookings.length > 0 && (
              <div className="pt-6">
                <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
                  Legacy Bookings
                </h2>
                <div className="space-y-3">
                  {legacyBookings.map((b) => (
                    <div
                      key={b.id}
                      className="rounded-2xl border border-slate-200 bg-white p-4 text-sm"
                    >
                      <span className="font-mono font-bold">{b.bookingCode}</span>{" "}
                      · {b.turfName} ({b.groundCodes.join(", ")}) · {b.status} ·{" "}
                      {formatINR(b.totalPaise)}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </main>

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title={
          cancelTarget
            ? `Cancel ${cancelTarget.bookingCode}?`
            : "Cancel booking?"
        }
        description={
          cancelTarget?.status === "PENDING_APPROVAL"
            ? "Pending approval requests receive a 100% reservation-fee refund."
            : `Refund eligibility follows this venue's policy (${formatCancelTierSummary(cancelTarget?.cancelPolicy)}).`
        }
        confirmLabel="Confirm Cancellation"
        cancelLabel="Keep Booking"
        tone="danger"
        busy={Boolean(cancelTarget && busyId === cancelTarget.id)}
        onCancel={() => {
          setCancelTarget(null);
          setCancelReason("");
        }}
        onConfirm={() => void confirmCancelBooking()}
      >
        <div>
          <label
            htmlFor="cancel-reason"
            className="block text-xs font-semibold text-slate-700"
          >
            Reason (optional)
          </label>
          <textarea
            id="cancel-reason"
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            maxLength={300}
            rows={2}
            placeholder="Let the venue know why you're cancelling"
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F172A] focus:outline-none"
          />
        </div>
      </ConfirmDialog>

      <QrPassModal booking={qrTarget} onClose={() => setQrTarget(null)} />

      <ReceiptModal
        booking={receiptTarget}
        onClose={() => setReceiptTarget(null)}
        onAcknowledged={() => {
          setMessage({ type: "ok", text: "Receipt confirmed. Thank you!" });
          void loadData({ silent: true });
        }}
        onOpenDispute={(b) => setDisputeTarget(b)}
      />

      <DisputeModal
        booking={disputeTarget}
        onClose={() => setDisputeTarget(null)}
        onSubmitted={() => {
          setMessage({
            type: "ok",
            text: "Dispute submitted for BookYourPlay Admin review.",
          });
          void loadData({ silent: true });
        }}
      />

      <ReviewModal
        booking={reviewTarget}
        onClose={() => setReviewTarget(null)}
        onSubmitted={() => {
          setMessage({
            type: "ok",
            text: "Thanks! Your verified review has been published.",
          });
          void loadData({ silent: true });
        }}
      />

      <MobileLoginModal
        open={loginOpen}
        onClose={() => setLoginOpen(false)}
        onSuccess={() => void loadData()}
      />
    </div>
  );
}
