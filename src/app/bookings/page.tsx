"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Calendar,
  Clock,
  Loader2,
  MapPin,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import { formatINR } from "@/lib/utils";
import { formatIstDateDisplay, formatIstTimeLabel } from "@/lib/time";
import {
  MobileLoginModal,
  type ClientUser,
} from "@/components/auth/MobileLoginModal";

interface MyBooking {
  id: string;
  bookingCode: string;
  scope: "GROUND" | "FULL_TURF";
  turfCode: string;
  turfName: string;
  groundCodes: string[];
  businessDate: string;
  startAt: string;
  endAt: string;
  durationMinutes: number;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  totalPaise: number;
  cancelledReason: string | null;
}

export default function MyBookingsPage() {
  const [user, setUser] = useState<ClientUser | null | undefined>(undefined);
  const [bookings, setBookings] = useState<MyBooking[]>([]);
  const [loading, setLoading] = useState(true);
  const [loginOpen, setLoginOpen] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [renderedAtMs, setRenderedAtMs] = useState<number>(0);
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const meRes = await fetch("/api/auth/me", { cache: "no-store" });
      const meData = await meRes.json();
      setUser(meData.user || null);
      if (meData.user) {
        const bRes = await fetch("/api/bookings", { cache: "no-store" });
        const bData = await bRes.json();
        setBookings(bData.bookings || []);
      } else {
        setBookings([]);
      }
      setRenderedAtMs(Date.now());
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

  async function cancelBooking(b: MyBooking) {
    if (
      !confirm(
        `Cancel booking ${b.bookingCode}? If paid online, eligible refund will be initiated automatically.`
      )
    ) {
      return;
    }
    setCancellingId(b.id);
    setMessage(null);
    try {
      const res = await fetch(`/api/bookings/${b.id}/cancel`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Cancellation failed");
      setMessage({
        type: "ok",
        text:
          data.refundAmountPaise > 0
            ? `Cancelled ${b.bookingCode}. Refund of ${formatINR(data.refundAmountPaise)} initiated.`
            : `Booking ${b.bookingCode} cancelled and slot released.`,
      });
      loadData();
    } catch (err) {
      setMessage({
        type: "err",
        text: err instanceof Error ? err.message : "Could not cancel booking",
      });
    } finally {
      setCancellingId(null);
    }
  }

  return (
    <div className="min-h-screen bg-[#f6f8f7]">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3.5 sm:px-6">
          <Link
            href="/"
            className="flex items-center gap-2 text-sm font-semibold text-slate-700 hover:text-emerald-700"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Booking
          </Link>
          {user && (
            <span className="text-sm font-semibold text-emerald-800">
              {user.username || user.phoneE164}
            </span>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-extrabold text-slate-900">My Bookings</h1>
        <p className="mt-1 text-sm text-slate-500">
          Show your booking code at the turf desk for quick check-in. Self-cancellation is open up to 4 hours before slot start.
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
            <Loader2 className="h-7 w-7 animate-spin text-emerald-700" />
          </div>
        ) : !user ? (
          <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-10 text-center">
            <h2 className="text-lg font-bold text-slate-900">
              Sign in to view your bookings
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Log in with the mobile number you used while booking.
            </p>
            <button
              type="button"
              onClick={() => setLoginOpen(true)}
              className="mt-5 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800"
            >
              Login with Mobile OTP
            </button>
          </div>
        ) : bookings.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-10 text-center">
            <h2 className="text-lg font-bold text-slate-900">No bookings yet</h2>
            <p className="mt-1 text-sm text-slate-500">
              Grab a pitch slot on Turf A, B, or C for your next match!
            </p>
            <Link
              href="/"
              className="mt-5 inline-flex rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800"
            >
              Book a Turf Slot
            </Link>
          </div>
        ) : (
          <div className="mt-6 space-y-4">
            {bookings.map((b) => {
              const start = new Date(b.startAt);
              const end = new Date(b.endAt);
              const canCancel =
                ["HOLD", "CONFIRMED"].includes(b.status) &&
                start.getTime() > renderedAtMs;

              const statusColor =
                b.status === "CONFIRMED" || b.status === "CHECKED_IN" || b.status === "COMPLETED"
                  ? "bg-emerald-100 text-emerald-800"
                  : b.status === "HOLD"
                    ? "bg-amber-100 text-amber-800"
                    : "bg-slate-100 text-slate-600";

              return (
                <div
                  key={b.id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-slate-900">
                          {b.bookingCode}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusColor}`}
                        >
                          {b.status}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
                          {b.paymentStatus === "PAID"
                            ? "Paid Online"
                            : b.paymentStatus === "REFUNDED"
                              ? "Refunded"
                              : b.paymentStatus === "PARTIAL_REFUND"
                                ? "Partial Refund"
                                : b.paymentMethod === "PAY_AT_TURF"
                                  ? "Pay at Turf"
                                  : b.paymentStatus}
                        </span>
                      </div>
                      <h3 className="mt-2 text-base font-bold text-slate-900">
                        {b.turfName} •{" "}
                        {b.scope === "FULL_TURF"
                          ? `Full Turf (${b.groundCodes.join(" + ")})`
                          : `Ground ${b.groundCodes.join(", ")}`}
                      </h3>
                      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                        <span className="flex items-center gap-1">
                          <Calendar className="h-3.5 w-3.5 text-emerald-700" />
                          {formatIstDateDisplay(b.businessDate)}
                        </span>
                        <span className="flex items-center gap-1 tabular-nums">
                          <Clock className="h-3.5 w-3.5 text-emerald-700" />
                          {formatIstTimeLabel(start)} – {formatIstTimeLabel(end)} (
                          {b.durationMinutes / 60} hr)
                        </span>
                        <span className="flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5 text-emerald-700" />
                          Turf {b.turfCode}
                        </span>
                      </div>
                    </div>

                    <div className="text-right">
                      <p className="text-xl font-extrabold text-slate-900 tabular-nums">
                        {formatINR(b.totalPaise)}
                      </p>
                      {canCancel && (
                        <button
                          type="button"
                          disabled={cancellingId === b.id}
                          onClick={() => cancelBooking(b)}
                          className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                        >
                          {cancellingId === b.id ? "Cancelling..." : "Cancel Booking"}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      <MobileLoginModal
        open={loginOpen}
        onClose={() => setLoginOpen(false)}
        onSuccess={() => loadData()}
      />
    </div>
  );
}
