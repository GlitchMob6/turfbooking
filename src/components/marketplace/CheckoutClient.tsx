"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import Script from "next/script";
import {
  ArrowLeft,
  Calendar,
  Clock,
  CreditCard,
  Loader2,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import {
  MobileLoginModal,
  type ClientUser,
} from "@/components/auth/MobileLoginModal";

declare global {
  interface Window {
    Cashfree?: (opts: { mode: "sandbox" | "production" }) => {
      checkout: (args: {
        paymentSessionId: string;
        redirectTarget?: "_modal" | "_self";
      }) => Promise<{ error?: { message?: string }; paymentDetails?: unknown }>;
    };
  }
}

interface QuoteData {
  durationMinutes: number;
  subtotalPaise: number;
  discountPaise: number;
  totalPaise: number;
  reservationFeeMode: "MANDATORY" | "OPTIONAL" | "NONE";
  suggestedReservationFeePaise: number;
  remainingPayableIfFeePaidPaise: number;
}

interface CreatedBooking {
  id: string;
  bookingCode: string;
  status: string;
  reservationFeePaise: number;
  checkoutExpiresAt: string | null;
}

interface PaymentSession {
  cfOrderId: string;
  paymentSessionId: string;
  amountPaise: number;
  environment: "SANDBOX" | "PRODUCTION";
  mock: boolean;
}

function formatInr(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN")}`;
}

function formatClock12(iso: string, tz: string): string {
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: tz || "Asia/Kolkata",
  })
    .format(new Date(iso))
    .replace(/\s+/g, "")
    .toLowerCase();
}

export function CheckoutClient() {
  const router = useRouter();
  const params = useSearchParams();

  const resumeBookingId = params.get("bookingId") ?? "";
  const venueId = params.get("venueId") ?? "";
  const venueSlug = params.get("venueSlug") ?? "";
  const venueName = params.get("venueName") ?? "Cricket Venue";
  const packageId = params.get("packageId") ?? "";
  const packageName = params.get("packageName") ?? "Selected Package";
  const businessDate = params.get("date") ?? "";
  const startAt = params.get("startAt") ?? "";
  const endAt = params.get("endAt") ?? "";
  const tz = params.get("tz") ?? "Asia/Kolkata";
  const initialPayFee = params.get("payFee") === "1";
  const initialNotes = params.get("notes") ?? "";

  const idempotencyKeyRef = useRef<string>("");
  const [user, setUser] = useState<ClientUser | null | undefined>(undefined);
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginStep, setLoginStep] = useState<"PHONE" | "LINK_PHONE">("PHONE");

  const [quote, setQuote] = useState<QuoteData | null>(null);
  const [resumedHoldExpired, setResumedHoldExpired] = useState(false);
  const [resumedVenueSlug, setResumedVenueSlug] = useState(venueSlug);
  const [resumedVenueName, setResumedVenueName] = useState(venueName);
  const [resumedPackageName, setResumedPackageName] = useState(packageName);
  const [resumedDate, setResumedDate] = useState(businessDate);
  const [resumedStartAt, setResumedStartAt] = useState(startAt);
  const [resumedEndAt, setResumedEndAt] = useState(endAt);
  const [resumedTz, setResumedTz] = useState(tz);
  const missingParams = resumeBookingId
    ? false
    : !venueId || !packageId || !businessDate || !startAt || !endAt;
  const [loading, setLoading] = useState(!missingParams);
  const [payFee, setPayFee] = useState(initialPayFee);
  const [notes, setNotes] = useState(initialNotes);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [pendingBooking, setPendingBooking] = useState<CreatedBooking | null>(null);
  const [paymentSession, setPaymentSession] = useState<PaymentSession | null>(null);
  const [mockOpen, setMockOpen] = useState(false);
  const [cashfreeBusy, setCashfreeBusy] = useState(false);

  useEffect(() => {
    if (missingParams) return;
    let active = true;
    const t = setTimeout(() => {
      void (async () => {
        setLoading(true);
        setError(null);
        try {
          if (resumeBookingId) {
            const [meRes, bRes] = await Promise.all([
              fetch("/api/auth/me", { cache: "no-store" }),
              fetch(`/api/marketplace/bookings/${encodeURIComponent(resumeBookingId)}`, {
                cache: "no-store",
              }),
            ]);
            if (!active) return;
            if (meRes.ok) {
              const meData = await meRes.json();
              setUser((meData.user as ClientUser | null) ?? null);
            }
            const bData = await bRes.json();
            if (!active) return;
            if (!bRes.ok) {
              throw new Error(bData.error || "Could not load booking to resume.");
            }
            const b = bData.booking as CreatedBooking & {
              venueName?: string;
              venueSlug?: string;
              venueTimezone?: string;
              packageName?: string;
              businessDate: string;
              startAt: string;
              endAt: string;
              durationMinutes: number;
              totalPaise: number;
              subtotalPaise?: number;
              discountPaise?: number;
              reservationFeeStatus?: string;
            };
            setPendingBooking(b);
            setResumedVenueSlug(b.venueSlug ?? venueSlug);
            setResumedVenueName(b.venueName ?? venueName);
            setResumedPackageName(b.packageName ?? packageName);
            setResumedDate(b.businessDate);
            setResumedStartAt(b.startAt);
            setResumedEndAt(b.endAt);
            setResumedTz(b.venueTimezone ?? tz);
            if (b.status !== "PENDING_PAYMENT") {
              setResumedHoldExpired(true);
              throw new Error(
                b.reservationFeeStatus === "PAID"
                  ? "This booking's reservation fee is already paid."
                  : `This booking cannot be resumed (status: ${b.status}).`
              );
            }
            if (
              b.checkoutExpiresAt &&
              new Date(b.checkoutExpiresAt).getTime() <= Date.now()
            ) {
              setResumedHoldExpired(true);
              throw new Error(
                "Your payment hold has expired. Please select another slot."
              );
            }
            setQuote({
              durationMinutes: b.durationMinutes,
              subtotalPaise: b.subtotalPaise ?? b.totalPaise,
              discountPaise: b.discountPaise ?? 0,
              totalPaise: b.totalPaise,
              reservationFeeMode: "MANDATORY",
              suggestedReservationFeePaise: b.reservationFeePaise,
              remainingPayableIfFeePaidPaise: Math.max(
                0,
                b.totalPaise - b.reservationFeePaise
              ),
            });
            setPayFee(true);
            return;
          }

          const [meRes, qRes] = await Promise.all([
            fetch("/api/auth/me", { cache: "no-store" }),
            fetch("/api/marketplace/quote", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                venueId,
                packageId,
                businessDate,
                startAt,
                endAt,
              }),
            }),
          ]);
          if (!active) return;
          if (meRes.ok) {
            const meData = await meRes.json();
            setUser((meData.user as ClientUser | null) ?? null);
          }
          const qData = await qRes.json();
          if (!active) return;
          if (!qRes.ok) throw new Error(qData.error || "Could not load quote.");
          const parsed = qData as QuoteData;
          setQuote(parsed);
          if (parsed.reservationFeeMode === "MANDATORY") {
            setPayFee(true);
          } else if (parsed.reservationFeeMode === "NONE") {
            setPayFee(false);
          }
        } catch (e) {
          if (!active) return;
          setError(e instanceof Error ? e.message : "Failed to load checkout.");
        } finally {
          if (active) setLoading(false);
        }
      })();
    }, 0);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [missingParams, resumeBookingId, venueSlug, venueName, packageName, tz, venueId, packageId, businessDate, startAt, endAt]);

  async function launchCashfree(booking: CreatedBooking, payment: PaymentSession) {
    setPendingBooking(booking);
    setPaymentSession(payment);

    if (payment.mock) {
      setMockOpen(true);
      return;
    }

    if (!window.Cashfree) {
      setError("Payment SDK is still loading. Tap Pay Now again in a second.");
      return;
    }

    setCashfreeBusy(true);
    setError(null);
    try {
      const cf = window.Cashfree({
        mode: payment.environment === "PRODUCTION" ? "production" : "sandbox",
      });
      const result = await cf.checkout({
        paymentSessionId: payment.paymentSessionId,
        redirectTarget: "_modal",
      });

      if (result.error?.message) {
        setError(result.error.message);
        return;
      }

      // Authoritative server-side verification (never trusts client callback alone)
      const vRes = await fetch(
        `/api/marketplace/bookings/${booking.id}/verify-payment`,
        { method: "POST" }
      );
      const vData = await vRes.json();
      if (!vRes.ok) throw new Error(vData.error || "Could not verify payment.");

      if (vData.booking?.status === "PENDING_APPROVAL") {
        setStatusMessage(
          `Payment verified for ${booking.bookingCode}! Sent to venue for manual approval.`
        );
        router.push("/bookings");
      } else if (vData.booking?.reservationFeeStatus === "REFUND_PENDING") {
        setStatusMessage(
          "Payment arrived after checkout expiry. A 100% refund has been queued automatically."
        );
      } else {
        setError(
          "Payment is still confirming. Check My Bookings shortly or retry verification."
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Payment could not be completed.");
    } finally {
      setCashfreeBusy(false);
    }
  }

  async function handleSubmit() {
    if (!quote) return;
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

    if (pendingBooking && paymentSession) {
      await launchCashfree(pendingBooking, paymentSession);
      return;
    }

    // Resume payment for an existing PENDING_PAYMENT booking — NEVER create a duplicate booking.
    if (resumeBookingId) {
      setSubmitting(true);
      setError(null);
      setStatusMessage(null);
      try {
        const res = await fetch(
          `/api/marketplace/bookings/${encodeURIComponent(resumeBookingId)}/resume-payment`,
          { method: "POST" }
        );
        const data = await res.json();
        if (!res.ok) {
          if (data.code === "HOLD_EXPIRED" || data.code === "ORDER_NOT_RESUMABLE") {
            setResumedHoldExpired(true);
          }
          throw new Error(data.error || "Could not resume payment.");
        }
        await launchCashfree(
          data.booking as CreatedBooking,
          data.payment as PaymentSession
        );
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not resume payment.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = crypto.randomUUID();
    }

    setSubmitting(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/marketplace/bookings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKeyRef.current,
        },
        body: JSON.stringify({
          venueId,
          packageId,
          businessDate,
          startAt,
          endAt,
          payReservationFee: payFee,
          notes: notes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.code === "PHONE_REQUIRED") {
          setLoginStep("LINK_PHONE");
          setLoginOpen(true);
          return;
        }
        throw new Error(data.error || "Could not create booking request.");
      }

      const booking = data.booking as CreatedBooking;
      const payment = (data.payment ?? null) as PaymentSession | null;

      if (payment && booking.status === "PENDING_PAYMENT") {
        await launchCashfree(booking, payment);
        return;
      }

      setStatusMessage(
        `Request ${booking.bookingCode} submitted! Awaiting manual approval from the venue.`
      );
      router.push("/bookings");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Checkout failed.");
    } finally {
      setSubmitting(false);
    }
  }

  async function simulateMockPay(
    outcome: "SUCCESS" | "FAIL" | "LATE_CAPTURE_AFTER_EXPIRY"
  ) {
    if (!pendingBooking) return;
    setCashfreeBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/marketplace/bookings/${pendingBooking.id}/mock-pay`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ outcome }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Mock payment failed.");
      setMockOpen(false);

      if (outcome === "SUCCESS") {
        setStatusMessage(
          `Sandbox payment captured for ${pendingBooking.bookingCode}! Moved to PENDING_APPROVAL.`
        );
        router.push("/bookings");
      } else if (outcome === "LATE_CAPTURE_AFTER_EXPIRY") {
        setStatusMessage(
          `Late capture safely reconciled: ${pendingBooking.bookingCode} marked REFUND_PENDING (100% refund), never auto-approved.`
        );
      } else {
        setPendingBooking(null);
        setPaymentSession(null);
        idempotencyKeyRef.current = "";
        setError("Payment failed and slot lock was released. You can try again.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Mock payment error.");
    } finally {
      setCashfreeBusy(false);
    }
  }

  const effectiveFee =
    quote && payFee && quote.reservationFeeMode !== "NONE"
      ? quote.suggestedReservationFeePaise
      : 0;
  const remainingAtVenue = quote
    ? Math.max(0, quote.totalPaise - effectiveFee)
    : 0;

  return (
    <main className="mx-auto max-w-3xl px-4 pb-16 pt-6 sm:px-6">
      <Script
        src="https://sdk.cashfree.com/js/v3/cashfree.js"
        strategy="afterInteractive"
      />

      <Link
        href={resumedVenueSlug ? `/venues/${resumedVenueSlug}` : "/"}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-[#0F172A]"
      >
        <ArrowLeft className="h-4 w-4" /> Back to venue
      </Link>

      <h1 className="mt-4 font-display text-2xl font-extrabold tracking-[-0.02em] text-[#0F172A] sm:text-3xl">
        Checkout
      </h1>
      <p className="mt-1 text-sm text-slate-600">
        Review your slot and bill breakdown before submitting your booking request.
      </p>

      {missingParams ? (
        <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
          Booking details are missing. Go back and pick a slot first.
        </div>
      ) : loading ? (
        <div className="mt-8 flex items-center justify-center py-16 text-slate-500">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      ) : !quote ? (
        <div className="mt-6 rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
          {error || "Could not compute quote for this slot."}
        </div>
      ) : (
        <div className="mt-6 space-y-4">
          {statusMessage && (
            <div className="flex items-start gap-2 rounded-xl border border-lime-300 bg-lime-50 p-4 text-sm text-lime-900">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{statusMessage}</span>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="font-display text-lg font-extrabold text-[#0F172A]">
              {resumedVenueName}
            </h2>
            <p className="text-xs font-medium text-slate-500">{resumedPackageName}</p>
            <div className="mt-3 flex flex-wrap gap-4 text-sm text-slate-700">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Calendar className="h-4 w-4 text-[#4D7C0F]" />
                {resumedDate}
              </span>
              <span className="inline-flex items-center gap-1.5 font-medium tabular-nums">
                <Clock className="h-4 w-4 text-[#4D7C0F]" />
                {formatClock12(resumedStartAt, resumedTz)} to {formatClock12(resumedEndAt, resumedTz)}
              </span>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <h3 className="text-sm font-bold text-[#0F172A]">Bill Breakdown</h3>
            <div className="mt-3 space-y-2 text-sm tabular-nums">
              <div className="flex justify-between">
                <span className="text-slate-600">Booking total</span>
                <span className="font-semibold text-[#0F172A]">
                  {formatInr(quote.totalPaise)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">
                  Advance reservation fee (deducted)
                </span>
                <span className="font-semibold text-[#3F6212]">
                  − {formatInr(effectiveFee)}
                </span>
              </div>
              <div className="flex justify-between border-t border-slate-100 pt-2.5 text-base font-extrabold text-[#0F172A]">
                <span>Remaining payable at ground</span>
                <span>{formatInr(remainingAtVenue)}</span>
              </div>
            </div>

            {quote.reservationFeeMode === "OPTIONAL" &&
              quote.suggestedReservationFeePaise > 0 &&
              !pendingBooking && (
                <label className="mt-4 flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                  <span className="font-medium text-slate-800">
                    Pay {formatInr(quote.suggestedReservationFeePaise)} online advance via Cashfree UPI now
                  </span>
                  <input
                    type="checkbox"
                    checked={payFee}
                    onChange={(e) => setPayFee(e.target.checked)}
                    className="h-4 w-4 accent-[#0F172A]"
                  />
                </label>
              )}
          </section>

          <section className="rounded-2xl border border-blue-200 bg-blue-50/70 p-4 text-xs leading-relaxed text-blue-950">
            <p className="flex items-center gap-1.5 font-bold">
              <ShieldCheck className="h-4 w-4 text-blue-700" />
              Manual Venue Approval Required
            </p>
            <p className="mt-1">
              Paying an advance never bypasses approval. The venue owner/manager reviews every request manually (usually within 15 minutes). Declined or unanswered requests receive a 100% refund.
            </p>
          </section>

          {!pendingBooking && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5">
              <label className="block text-xs font-semibold text-slate-700">
                Notes for venue (optional)
              </label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                maxLength={240}
                rows={2}
                placeholder="e.g. Bringing our own tennis balls"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#0F172A]"
              />
            </section>
          )}

          <button
            type="button"
            disabled={submitting || cashfreeBusy || resumedHoldExpired}
            onClick={() => void handleSubmit()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#A3E635] px-5 py-3.5 text-sm font-extrabold text-[#0F172A] transition hover:bg-[#84CC16] disabled:opacity-60"
          >
            {submitting || cashfreeBusy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : effectiveFee > 0 ? (
              <CreditCard className="h-4 w-4" />
            ) : null}
            {resumedHoldExpired
              ? "Hold Expired — Pick Another Slot"
              : effectiveFee > 0
                ? pendingBooking
                  ? `Retry Cashfree Payment (${formatInr(effectiveFee)})`
                  : `Proceed to Payment (${formatInr(effectiveFee)})`
                : "Confirm & Submit Booking Request"}
          </button>
        </div>
      )}

      {mockOpen && pendingBooking && paymentSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-700">
              Sandbox Mock Cashfree Gateway
            </p>
            <h2 className="mt-1 text-lg font-extrabold text-[#0F172A]">
              Simulate Advance Payment ({formatInr(paymentSession.amountPaise)})
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Booking <strong className="font-mono">{pendingBooking.bookingCode}</strong> · No real money charged. Mock mode is hard-disabled in production.
            </p>
            <div className="mt-5 space-y-2.5">
              <button
                type="button"
                disabled={cashfreeBusy}
                onClick={() => void simulateMockPay("SUCCESS")}
                className="w-full rounded-xl bg-[#A3E635] px-4 py-2.5 text-sm font-bold text-[#0F172A] hover:bg-[#84CC16]"
              >
                Simulate UPI Success → Pending Approval
              </button>
              <button
                type="button"
                disabled={cashfreeBusy}
                onClick={() => void simulateMockPay("FAIL")}
                className="w-full rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-sm font-semibold text-rose-700 hover:bg-rose-100"
              >
                Simulate Payment Failed (Release Slot)
              </button>
              <button
                type="button"
                disabled={cashfreeBusy}
                onClick={() => void simulateMockPay("LATE_CAPTURE_AFTER_EXPIRY")}
                className="w-full rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-semibold text-amber-800 hover:bg-amber-100"
              >
                Simulate Late Capture (Test 100% Refund)
              </button>
              <button
                type="button"
                onClick={() => setMockOpen(false)}
                className="w-full rounded-xl px-4 py-2 text-xs font-semibold text-slate-500 hover:text-slate-800"
              >
                Close (Resume later in My Bookings)
              </button>
            </div>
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
