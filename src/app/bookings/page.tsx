"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Calendar,
  Clock,
  Loader2,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import { formatINR } from "@/lib/utils";
import { formatIstDateDisplay, formatIstTimeLabel } from "@/lib/time";
import {
  MobileLoginModal,
  type ClientUser,
} from "@/components/auth/MobileLoginModal";
import { BytHeader } from "@/components/marketplace/BytHeader";

interface MarketplaceBookingRow {
  id: string;
  bookingCode: string;
  businessDate: string;
  startAt: string;
  endAt: string;
  durationMinutes: number;
  status: string;
  totalPaise: number;
  reservationFeePaise: number;
  reservationFeeStatus: string;
  remainingDuePaise: number;
}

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

export default function MyBookingsPage() {
  const [user, setUser] = useState<ClientUser | null | undefined>(undefined);
  const [mktBookings, setMktBookings] = useState<MarketplaceBookingRow[]>([]);
  const [legacyBookings, setLegacyBookings] = useState<LegacyBooking[]>([]);
  const [loading, setLoading] = useState(true);
  const [loginOpen, setLoginOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const meRes = await fetch("/api/auth/me", { cache: "no-store" });
      const meData = await meRes.json();
      setUser(meData.user || null);
      if (meData.user) {
        const [mRes, lRes] = await Promise.all([
          fetch("/api/marketplace/bookings", { cache: "no-store" }),
          fetch("/api/bookings", { cache: "no-store" }),
        ]);
        if (mRes.ok) setMktBookings((await mRes.json()).items || []);
        if (lRes.ok) setLegacyBookings((await lRes.json()).bookings || []);
      } else {
        setMktBookings([]);
        setLegacyBookings([]);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadData();
    }, 0);
    return () => clearTimeout(t);
  }, [loadData]);

  async function cancelMarketplace(b: MarketplaceBookingRow) {
    if (
      !confirm(
        `Cancel ${b.bookingCode}? Pending approval requests receive a 100% refund.`
      )
    ) {
      return;
    }
    setBusyId(b.id);
    setMessage(null);
    try {
      const res = await fetch(`/api/marketplace/bookings/${b.id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Cancellation failed");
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
    } finally {
      setBusyId(null);
    }
  }

  async function verifyPayment(b: MarketplaceBookingRow) {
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
          text: `Payment not captured yet for ${b.bookingCode}. Complete checkout or cancel to release the slot.`,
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

  async function confirmAttendance(b: MarketplaceBookingRow) {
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
        <h1 className="mt-3 font-display text-2xl font-extrabold text-[#0F172A]">
          My Bookings
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Track manual venue approvals, confirm attendance, and manage cancellations.
        </p>

        {message && (
          <div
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
            {message.text}
          </div>
        )}

        {loading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-7 w-7 animate-spin text-[#0F172A]" />
          </div>
        ) : !user ? (
          <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-10 text-center">
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              Sign in to view your bookings
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Sign in with Google to view your booking requests, status, and receipts.
            </p>
            <button
              type="button"
              onClick={() => setLoginOpen(true)}
              className="mt-5 rounded-xl bg-[#A3E635] px-5 py-2.5 text-sm font-bold text-[#0F172A]"
            >
              Sign in with Google
            </button>
          </div>
        ) : mktBookings.length === 0 && legacyBookings.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-10 text-center">
            <h2 className="font-display text-lg font-bold text-[#0F172A]">
              No bookings yet
            </h2>
            <Link
              href="/"
              className="mt-5 inline-flex rounded-xl bg-[#84CC16] px-5 py-2.5 text-sm font-bold text-[#0F172A]"
            >
              Discover Venues
            </Link>
          </div>
        ) : (
          <div className="mt-6 space-y-4">
            {mktBookings.map((b) => {
              const start = new Date(b.startAt);
              const end = new Date(b.endAt);
              const canCancel = [
                "PENDING_PAYMENT",
                "PENDING_APPROVAL",
                "APPROVED",
                "ATTENDANCE_CONFIRMED",
              ].includes(b.status);
              const feePaid =
                b.reservationFeeStatus === "PAID" ? b.reservationFeePaise : 0;

              return (
                <div
                  key={b.id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-[#0F172A]">
                          {b.bookingCode}
                        </span>
                        <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-bold text-blue-800">
                          {b.status}
                        </span>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                        <span className="flex items-center gap-1">
                          <Calendar className="h-3.5 w-3.5 text-[#4D7C0F]" />
                          {formatIstDateDisplay(b.businessDate)}
                        </span>
                        <span className="flex items-center gap-1 tabular-nums">
                          <Clock className="h-3.5 w-3.5 text-[#4D7C0F]" />
                          {formatIstTimeLabel(start).replace(/\s+/g, "").toLowerCase()} to{" "}
                          {formatIstTimeLabel(end).replace(/\s+/g, "").toLowerCase()}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs text-slate-500">
                        Total {formatINR(b.totalPaise)} · Fee paid{" "}
                        {formatINR(feePaid)} · Remaining due{" "}
                        <strong className="text-[#0F172A]">
                          {formatINR(b.remainingDuePaise)}
                        </strong>
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {b.status === "PENDING_PAYMENT" && (
                        <button
                          type="button"
                          disabled={busyId === b.id}
                          onClick={() => void verifyPayment(b)}
                          className="rounded-xl bg-[#A3E635] px-3 py-1.5 text-xs font-bold text-[#0F172A]"
                        >
                          Verify Payment
                        </button>
                      )}
                      {b.status === "APPROVED" && (
                        <button
                          type="button"
                          disabled={busyId === b.id}
                          onClick={() => void confirmAttendance(b)}
                          className="rounded-xl bg-[#84CC16] px-3 py-1.5 text-xs font-bold text-[#0F172A]"
                        >
                          Confirm Attendance
                        </button>
                      )}
                      {canCancel && (
                        <button
                          type="button"
                          disabled={busyId === b.id}
                          onClick={() => void cancelMarketplace(b)}
                          className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700"
                        >
                          {b.status === "PENDING_APPROVAL"
                            ? "Cancel (100% Refund)"
                            : "Cancel"}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {legacyBookings.length > 0 && (
              <div className="pt-4">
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
          </div>
        )}
      </main>

      <MobileLoginModal
        open={loginOpen}
        onClose={() => setLoginOpen(false)}
        onSuccess={() => void loadData()}
      />
    </div>
  );
}
