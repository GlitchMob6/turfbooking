"use client";

import { useState, useEffect } from "react";
import {
  X,
  CreditCard,
  Wallet,
  Clock,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  AlertCircle,
} from "lucide-react";
import type { PriceQuote } from "@/lib/pricing";
import type { ClientUser } from "@/components/auth/MobileLoginModal";
import { formatINR } from "@/lib/utils";
import Link from "next/link";

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

interface BookingSelectionSummary {
  turfId: string;
  turfName: string;
  turfCode: string;
  scope: "GROUND" | "FULL_TURF";
  groundId: string | null;
  groundLabel: string;
  businessDate: string;
  dateLabel: string;
  startAtIso: string;
  endAtIso: string;
  startLabel: string;
  endLabel: string;
  durationMinutes: number;
}

interface Props {
  open: boolean;
  onClose: () => void;
  selection: BookingSelectionSummary | null;
  quote: PriceQuote | null;
  user: ClientUser | null;
  payAtTurfEnabled: boolean;
  holdDurationMinutes: number;
  maxUnpaidAllowed: number;
  onBookingComplete: () => void;
  onRequireLogin: () => void;
}

function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function CheckoutDrawer(props: Props) {
  if (!props.open || !props.selection || !props.quote) return null;
  const resetKey = `${props.selection.startAtIso}:${props.selection.endAtIso}:${props.selection.groundId ?? "FULL"}`;
  return (
    <CheckoutDrawerInner
      key={resetKey}
      {...props}
      selection={props.selection}
      quote={props.quote}
    />
  );
}

function CheckoutDrawerInner({
  onClose,
  selection,
  quote,
  user,
  payAtTurfEnabled,
  holdDurationMinutes,
  maxUnpaidAllowed,
  onBookingComplete,
  onRequireLogin,
}: Omit<Props, "selection" | "quote"> & {
  selection: BookingSelectionSummary;
  quote: PriceQuote;
}) {
  const [paymentMethod, setPaymentMethod] = useState<"RAZORPAY" | "PAY_AT_TURF">(
    "RAZORPAY"
  );
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  // Post-hold mock checkout / success states
  const [confirmedBooking, setConfirmedBooking] = useState<{
    id: string;
    bookingCode: string;
    status: string;
    paymentStatus: string;
    totalPaise: number;
  } | null>(null);

  const [pendingMockOrder, setPendingMockOrder] = useState<{
    bookingId: string;
    bookingCode: string;
    orderId: string;
    amountPaise: number;
    expiresAt: string;
  } | null>(null);

  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (!pendingMockOrder) return;
    const update = () => {
      const diff = Math.max(
        0,
        Math.floor(
          (new Date(pendingMockOrder.expiresAt).getTime() - Date.now()) / 1000
        )
      );
      setSecondsLeft(diff);
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [pendingMockOrder]);

  const activeUnpaid = user?.activeUnpaidCount ?? 0;
  const quotaReached = activeUnpaid >= maxUnpaidAllowed;

  async function completeMockPayment() {
    if (!pendingMockOrder) return;
    setLoading(true);
    setError(null);
    try {
      const fakePaymentId = `pay_mock_${Math.random().toString(36).slice(2, 10)}`;
      const fakeSignature = `mock_sig_${pendingMockOrder.orderId}_${fakePaymentId}`;
      const res = await fetch(
        `/api/bookings/${pendingMockOrder.bookingId}/verify-payment`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            razorpayOrderId: pendingMockOrder.orderId,
            razorpayPaymentId: fakePaymentId,
            razorpaySignature: fakeSignature,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Payment verification failed");
      setPendingMockOrder(null);
      setConfirmedBooking({
        id: data.booking.id,
        bookingCode: data.booking.bookingCode,
        status: data.booking.status,
        paymentStatus: data.booking.paymentStatus,
        totalPaise: data.booking.totalPaise,
      });
      onBookingComplete();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleConfirm() {
    if (!selection) return;
    if (!user) {
      onRequireLogin();
      return;
    }
    setError(null);
    setLoading(true);

    try {
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          turfId: selection.turfId,
          scope: selection.scope,
          groundId: selection.groundId,
          businessDate: selection.businessDate,
          startAt: selection.startAtIso,
          endAt: selection.endAtIso,
          paymentMethod,
          idempotencyKey,
          notes: notes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 409) {
          onBookingComplete(); // Refresh grid so taken slot shows immediately
        }
        throw new Error(data.error || "Booking failed");
      }

      if (paymentMethod === "PAY_AT_TURF") {
        setConfirmedBooking({
          id: data.booking.id,
          bookingCode: data.booking.bookingCode,
          status: data.booking.status,
          paymentStatus: data.booking.paymentStatus,
          totalPaise: data.booking.totalPaise,
        });
        onBookingComplete();
        return;
      }

      // Razorpay flow
      if (data.razorpayOrder?.mock || !data.razorpayKeyId) {
        setPendingMockOrder({
          bookingId: data.booking.id,
          bookingCode: data.booking.bookingCode,
          orderId: data.razorpayOrder.id,
          amountPaise: data.razorpayOrder.amount,
          expiresAt: data.booking.holdExpiresAt,
        });
        onBookingComplete();
        return;
      }

      const loaded = await loadRazorpayScript();
      if (!loaded || !window.Razorpay) {
        throw new Error("Could not load Razorpay checkout. Please try again.");
      }

      const rzp = new window.Razorpay({
        key: data.razorpayKeyId,
        amount: data.razorpayOrder.amount,
        currency: "INR",
        name: "GreenPitch Arena",
        description: `${selection.turfCode} • ${selection.groundLabel} (${selection.startLabel}–${selection.endLabel})`,
        order_id: data.razorpayOrder.id,
        prefill: {
          name: user.username || "",
          contact: user.phoneE164,
        },
        theme: { color: "#15803d" },
        handler: async (resp: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          const vRes = await fetch(
            `/api/bookings/${data.booking.id}/verify-payment`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                razorpayOrderId: resp.razorpay_order_id,
                razorpayPaymentId: resp.razorpay_payment_id,
                razorpaySignature: resp.razorpay_signature,
              }),
            }
          );
          const vData = await vRes.json();
          if (vRes.ok) {
            setConfirmedBooking({
              id: vData.booking.id,
              bookingCode: vData.booking.bookingCode,
              status: vData.booking.status,
              paymentStatus: vData.booking.paymentStatus,
              totalPaise: vData.booking.totalPaise,
            });
            onBookingComplete();
          } else {
            setError(vData.error || "Payment verification pending.");
          }
        },
      });
      rzp.open();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not complete booking");
    } finally {
      setLoading(false);
    }
  }

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const ss = String(secondsLeft % 60).padStart(2, "0");

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/45 backdrop-blur-[2px]">
      <div className="mobile-drawer-panel flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <h2 className="text-lg font-bold text-slate-900">
            {confirmedBooking
              ? "Booking Confirmed!"
              : pendingMockOrder
                ? "Complete Payment"
                : "Review & Confirm"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {error && (
            <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {confirmedBooking ? (
            <div className="flex flex-col items-center py-6 text-center">
              <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                <CheckCircle2 className="h-9 w-9" />
              </div>
              <p className="text-sm font-medium text-emerald-700">
                Your turf slot is locked in!
              </p>
              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-5 py-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Booking Code
                </p>
                <p className="mt-0.5 font-mono text-2xl font-bold tracking-wide text-slate-900">
                  {confirmedBooking.bookingCode}
                </p>
              </div>
              <div className="mt-5 w-full space-y-2 rounded-xl border border-slate-200 p-4 text-left text-sm">
                <div className="flex justify-between">
                  <span className="text-slate-500">Turf & Ground</span>
                  <span className="font-semibold text-slate-900">
                    Turf {selection.turfCode} • {selection.groundLabel}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Date</span>
                  <span className="font-semibold text-slate-900">
                    {selection.dateLabel}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Time</span>
                  <span className="font-semibold text-slate-900 tabular-nums">
                    {selection.startLabel} – {selection.endLabel}
                  </span>
                </div>
                <div className="flex justify-between border-t border-slate-100 pt-2">
                  <span className="text-slate-500">Total Amount</span>
                  <span className="font-bold text-slate-900 tabular-nums">
                    {formatINR(confirmedBooking.totalPaise)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Payment</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                      confirmedBooking.paymentStatus === "PAID"
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-amber-100 text-amber-800"
                    }`}
                  >
                    {confirmedBooking.paymentStatus === "PAID"
                      ? "Paid Online"
                      : "Pay at Turf"}
                  </span>
                </div>
              </div>
              <div className="mt-6 flex w-full flex-col gap-2.5">
                <Link
                  href="/bookings"
                  onClick={onClose}
                  className="rounded-xl bg-emerald-700 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-800"
                >
                  View My Bookings
                </Link>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Done
                </button>
              </div>
            </div>
          ) : pendingMockOrder ? (
            <div className="space-y-5">
              <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
                <div className="flex items-center gap-2 text-sm font-medium text-amber-900">
                  <Clock className="h-4 w-4" />
                  <span>Slot held for checkout</span>
                </div>
                <span className="font-mono text-base font-bold text-amber-800 tabular-nums">
                  {mm}:{ss}
                </span>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  Razorpay Sandbox / Dev Mock Checkout
                </div>
                <p className="mt-2 text-sm text-slate-600">
                  Live Razorpay keys are not configured in this local environment. Click below to simulate a verified online payment for{" "}
                  <strong className="text-slate-900">
                    {pendingMockOrder.bookingCode}
                  </strong>
                  .
                </p>
                <div className="mt-4 flex items-baseline justify-between border-t border-slate-200 pt-3">
                  <span className="text-sm text-slate-500">Amount Due</span>
                  <span className="text-2xl font-bold text-slate-900 tabular-nums">
                    {formatINR(pendingMockOrder.amountPaise)}
                  </span>
                </div>
              </div>

              <button
                type="button"
                disabled={loading || secondsLeft === 0}
                onClick={completeMockPayment}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-3.5 text-sm font-semibold text-white transition hover:bg-emerald-800 disabled:opacity-50"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Simulate Successful Payment ({formatINR(pendingMockOrder.amountPaise)})
              </button>
              <button
                type="button"
                onClick={onClose}
                className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50"
              >
                Cancel & Release Hold Later
              </button>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Slot Summary */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="flex items-start justify-between">
                  <div>
                    <span className="inline-flex rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                      {selection.scope === "FULL_TURF" ? "Full Turf (Both Grounds)" : selection.groundLabel}
                    </span>
                    <h3 className="mt-2 text-base font-bold text-slate-900">
                      {selection.turfName}
                    </h3>
                    <p className="mt-0.5 text-sm text-slate-600">
                      {selection.dateLabel} •{" "}
                      <span className="font-semibold text-slate-900 tabular-nums">
                        {selection.startLabel} – {selection.endLabel}
                      </span>
                    </p>
                  </div>
                  <span className="rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 shadow-xs ring-1 ring-slate-200">
                    {selection.durationMinutes / 60} hr
                  </span>
                </div>
              </div>

              {/* Price Breakdown */}
              <div className="rounded-2xl border border-slate-200 p-4">
                <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Price Breakdown ({quote.dayType})
                </h4>
                <div className="space-y-1.5 text-sm">
                  {quote.breakdown.map((line, i) => (
                    <div key={i} className="flex items-center justify-between text-slate-600">
                      <span className="tabular-nums">
                        {line.slotStart} – {line.slotEnd}
                        {line.isPeak ? (
                          <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            PEAK
                          </span>
                        ) : null}
                      </span>
                      <span className="tabular-nums">
                        {selection.scope === "FULL_TURF"
                          ? formatINR(line.amountPaise * 2)
                          : formatINR(line.amountPaise)}
                      </span>
                    </div>
                  ))}

                  {quote.discountPaise > 0 && (
                    <div className="flex items-center justify-between border-t border-dashed border-slate-200 pt-2 text-emerald-700">
                      <span className="font-medium">Full Turf Bundle Discount</span>
                      <span className="font-semibold tabular-nums">
                        −{formatINR(quote.discountPaise)}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center justify-between border-t border-slate-200 pt-2.5 text-base font-bold text-slate-900">
                    <span>Total Payable</span>
                    <span className="tabular-nums">{formatINR(quote.totalPaise)}</span>
                  </div>
                </div>
              </div>

              {/* Payment Method */}
              <div>
                <h4 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Choose Payment Option
                </h4>
                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() => setPaymentMethod("RAZORPAY")}
                    className={`flex w-full items-start gap-3 rounded-xl border p-3.5 text-left transition ${
                      paymentMethod === "RAZORPAY"
                        ? "border-emerald-600 bg-emerald-50/50 ring-2 ring-emerald-100"
                        : "border-slate-200 hover:border-slate-300"
                    }`}
                  >
                    <CreditCard
                      className={`mt-0.5 h-5 w-5 shrink-0 ${
                        paymentMethod === "RAZORPAY" ? "text-emerald-700" : "text-slate-400"
                      }`}
                    />
                    <div className="flex-1">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-semibold text-slate-900">
                          Pay Online (Razorpay / UPI / Card)
                        </span>
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                          INSTANT
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Holds your slot for {holdDurationMinutes} mins while you pay securely.
                      </p>
                    </div>
                  </button>

                  {payAtTurfEnabled && (
                    <button
                      type="button"
                      disabled={quotaReached}
                      onClick={() => setPaymentMethod("PAY_AT_TURF")}
                      className={`flex w-full items-start gap-3 rounded-xl border p-3.5 text-left transition disabled:cursor-not-allowed disabled:opacity-55 ${
                        paymentMethod === "PAY_AT_TURF"
                          ? "border-emerald-600 bg-emerald-50/50 ring-2 ring-emerald-100"
                          : "border-slate-200 hover:border-slate-300"
                      }`}
                    >
                      <Wallet
                        className={`mt-0.5 h-5 w-5 shrink-0 ${
                          paymentMethod === "PAY_AT_TURF"
                            ? "text-emerald-700"
                            : "text-slate-400"
                        }`}
                      />
                      <div className="flex-1">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-semibold text-slate-900">
                            Pay at Turf (Cash / UPI)
                          </span>
                          <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                            {user ? `${activeUnpaid}/${maxUnpaidAllowed} used` : `Max ${maxUnpaidAllowed}`}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {quotaReached
                            ? "Unpaid booking limit reached. Pay online or finish an active slot."
                            : "Auto-confirmed now. Pay before your match starts at the desk."}
                        </p>
                      </div>
                    </button>
                  )}
                </div>
              </div>

              {/* Optional note */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-600">
                  Team Name / Notes (optional)
                </label>
                <input
                  type="text"
                  maxLength={240}
                  placeholder="e.g. Super Kings XI — need extra tennis balls"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
                />
              </div>
            </div>
          )}
        </div>

        {!confirmedBooking && !pendingMockOrder && (
          <div className="safe-bottom border-t border-slate-100 bg-white px-6 pt-4">
            <button
              type="button"
              disabled={loading || (paymentMethod === "PAY_AT_TURF" && quotaReached)}
              onClick={handleConfirm}
              className="mobile-action-btn flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {!user
                ? "Login with Mobile to Book"
                : paymentMethod === "RAZORPAY"
                  ? `Proceed to Pay ${formatINR(quote.totalPaise)}`
                  : `Confirm Pay-at-Turf (${formatINR(quote.totalPaise)})`}
            </button>
            <p className="mt-2 text-center text-[11px] text-slate-400">
              Free cancellation up to 4 hours before slot start.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
