"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import {
  computeExpectedRemainingPaise,
  formatPaiseInr,
  formatSlotTimeRange,
  formatStaffDateLabel,
  formatStaffErrorMessage,
  MAX_COLLECTED_AMOUNT_PAISE,
  safeParseJson,
  validateCollectedAmountPaise,
} from "./staffUtils";
import type { StaffBookingRow, StaffCollectionMethod } from "./types";

const COLLECTION_METHODS: ReadonlyArray<{
  value: StaffCollectionMethod;
  label: string;
}> = [
  { value: "CASH", label: "Cash" },
  { value: "UPI", label: "UPI" },
  { value: "CARD", label: "Card" },
  { value: "OTHER", label: "Other" },
];

function formatPaiseAsInputValue(paise: number): string {
  const safe = Math.max(0, Math.round(paise));
  if (safe % 100 === 0) return String(safe / 100);
  return (safe / 100).toFixed(2);
}

interface ActionBaseProps {
  booking: StaffBookingRow | null;
  venueTimezone: string;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export function ApproveBookingModal({
  booking,
  venueTimezone,
  onClose,
  onSuccess,
}: ActionBaseProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!booking) return null;

  async function handleConfirm() {
    if (!booking || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/owner/bookings/${booking.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = await safeParseJson(res);
      if (!res.ok) {
        setError(
          typeof data.error === "string"
            ? data.error
            : "Could not approve this booking."
        );
        return;
      }
      onSuccess(`Approved ${booking.bookingCode}. Customer has been notified.`);
      onClose();
    } catch (err) {
      setError(formatStaffErrorMessage(err, "Could not approve this booking."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open={Boolean(booking)}
      title={`Approve ${booking.bookingCode}?`}
      description={`${booking.customerName} · ${formatStaffDateLabel(booking.businessDate)} · ${formatSlotTimeRange(booking.startAt, booking.endAt, booking.venueTimezone || venueTimezone)}`}
      confirmLabel="Approve Booking"
      cancelLabel="Cancel"
      busy={busy}
      onConfirm={() => void handleConfirm()}
      onCancel={onClose}
    >
      <div className="space-y-3 text-sm text-slate-700">
        <p className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
          Total booking value:{" "}
          <strong className="tabular-nums text-[#0F172A]">
            {formatPaiseInr(booking.totalPaise)}
          </strong>{" "}
          · Advance paid:{" "}
          <strong className="tabular-nums text-[#0F172A]">
            {booking.reservationFeeStatus === "PAID"
              ? formatPaiseInr(booking.reservationFeePaise)
              : "₹0"}
          </strong>
        </p>
        {error && (
          <p
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
          >
            {error}
          </p>
        )}
      </div>
    </ConfirmDialog>
  );
}

export function RejectBookingModal({
  booking,
  venueTimezone,
  onClose,
  onSuccess,
}: ActionBaseProps) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!booking) return null;

  const trimmed = reason.trim();
  const isValid = trimmed.length >= 3 && trimmed.length <= 300;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!booking || busy) return;
    if (!isValid) {
      setError("Enter a rejection reason between 3 and 300 characters.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/owner/bookings/${booking.id}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: trimmed }),
      });
      const data = await safeParseJson(res);
      if (!res.ok) {
        setError(
          typeof data.error === "string"
            ? data.error
            : "Could not reject this booking."
        );
        return;
      }
      onSuccess(
        `Rejected ${booking.bookingCode}. Slot released and any paid advance queued for 100% refund.`
      );
      onClose();
    } catch (err) {
      setError(formatStaffErrorMessage(err, "Could not reject this booking."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={Boolean(booking)}
      onClose={busy ? () => {} : onClose}
      title={`Decline ${booking.bookingCode}`}
      description={`${booking.customerName} · ${formatStaffDateLabel(booking.businessDate)} · ${formatSlotTimeRange(booking.startAt, booking.endAt, booking.venueTimezone || venueTimezone)}`}
      maxWidthClass="max-w-md"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
          Declining releases the ground immediately. If a reservation fee was
          paid online, a 100% refund is automatically queued.
        </div>

        <div>
          <label
            htmlFor="staff-reject-reason"
            className="block text-xs font-bold uppercase tracking-wide text-slate-700"
          >
            Rejection reason (required)
          </label>
          <textarea
            id="staff-reject-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            maxLength={300}
            placeholder="e.g., Pitch maintenance scheduled during this hour"
            disabled={busy}
            className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-[#0F172A] outline-none focus:border-[#0F172A] focus:ring-2 focus:ring-[#A3E635]/50 disabled:bg-slate-50"
          />
          <p className="mt-1 text-right text-[11px] text-slate-500">
            {trimmed.length}/300
          </p>
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
          >
            {error}
          </p>
        )}

        <div className="flex flex-wrap justify-end gap-2.5 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Keep Request
          </button>
          <button
            type="submit"
            disabled={busy || !isValid}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-50"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Decline &amp; Refund
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function CompleteCollectModal({
  booking,
  venueTimezone,
  onClose,
  onSuccess,
}: ActionBaseProps) {
  const [amountInput, setAmountInput] = useState(() =>
    booking ? formatPaiseAsInputValue(computeExpectedRemainingPaise(booking)) : ""
  );
  // Explicitly do NOT preselect a payment method.
  const [method, setMethod] = useState<StaffCollectionMethod | "">("");
  const [varianceReason, setVarianceReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const expectedRemaining = booking
    ? computeExpectedRemainingPaise(booking)
    : 0;
  const feeDeducted =
    booking && booking.reservationFeeStatus === "PAID"
      ? Math.max(0, booking.reservationFeePaise)
      : 0;

  if (!booking) return null;

  const parsedValidation = validateCollectedAmountPaise(amountInput);
  const enteredPaise = parsedValidation.ok ? parsedValidation.paise : null;
  const hasVariance =
    enteredPaise !== null && enteredPaise !== expectedRemaining;
  const variancePaise =
    enteredPaise !== null ? enteredPaise - expectedRemaining : 0;
  const trimmedReason = varianceReason.trim();
  const varianceValid =
    !hasVariance || (trimmedReason.length >= 3 && trimmedReason.length <= 400);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!booking || busy) return;

    const amountCheck = validateCollectedAmountPaise(amountInput);
    if (!amountCheck.ok) {
      setError(amountCheck.error);
      return;
    }
    if (!method) {
      setError("Select a payment collection method before submitting.");
      return;
    }
    if (amountCheck.paise !== expectedRemaining && trimmedReason.length < 3) {
      setError(
        "A reason (at least 3 characters) is required when the collected amount differs from the remaining balance."
      );
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const payload: {
        actualCollectedPaise: number;
        collectionMethod: StaffCollectionMethod;
        varianceReason?: string;
      } = {
        actualCollectedPaise: amountCheck.paise,
        collectionMethod: method,
      };
      if (amountCheck.paise !== expectedRemaining) {
        payload.varianceReason = trimmedReason;
      }

      const res = await fetch(`/api/staff/bookings/${booking.id}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await safeParseJson(res);
      if (!res.ok) {
        setError(
          typeof data.error === "string"
            ? data.error
            : "Could not complete booking and record collection."
        );
        return;
      }
      onSuccess(
        `Completed ${booking.bookingCode} (${formatPaiseInr(amountCheck.paise)} via ${method}). Digital receipt issued.`
      );
      onClose();
    } catch (err) {
      setError(
        formatStaffErrorMessage(
          err,
          "Could not complete booking and record collection."
        )
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={Boolean(booking)}
      onClose={busy ? () => {} : onClose}
      title={`Complete & Collect · ${booking.bookingCode}`}
      description={`${booking.customerName} · ${formatSlotTimeRange(booking.startAt, booking.endAt, booking.venueTimezone || venueTimezone)}`}
      maxWidthClass="max-w-md"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-center text-xs">
          <div>
            <p className="text-slate-500">Total</p>
            <p className="mt-0.5 font-extrabold tabular-nums text-[#0F172A]">
              {formatPaiseInr(booking.totalPaise)}
            </p>
          </div>
          <div>
            <p className="text-slate-500">Advance Paid</p>
            <p className="mt-0.5 font-extrabold tabular-nums text-[#3F6212]">
              −{formatPaiseInr(feeDeducted)}
            </p>
          </div>
          <div>
            <p className="text-slate-500">Remaining Due</p>
            <p className="mt-0.5 font-extrabold tabular-nums text-[#0F172A]">
              {formatPaiseInr(expectedRemaining)}
            </p>
          </div>
        </div>

        <div>
          <label
            htmlFor="staff-collect-amount"
            className="block text-xs font-bold uppercase tracking-wide text-slate-700"
          >
            Actual collected amount (₹)
          </label>
          <input
            id="staff-collect-amount"
            type="text"
            inputMode="decimal"
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            disabled={busy}
            placeholder="0"
            className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold tabular-nums text-[#0F172A] outline-none focus:border-[#0F172A] focus:ring-2 focus:ring-[#A3E635]/50 disabled:bg-slate-50"
          />
          <p className="mt-1 text-[11px] text-slate-500">
            Up to 2 decimals · Max {formatPaiseInr(MAX_COLLECTED_AMOUNT_PAISE)}
          </p>
          {!parsedValidation.ok && amountInput.trim().length > 0 && (
            <p className="mt-1 text-xs font-medium text-rose-700">
              {parsedValidation.error}
            </p>
          )}
        </div>

        <fieldset>
          <legend className="block text-xs font-bold uppercase tracking-wide text-slate-700">
            Collection method (required)
          </legend>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {COLLECTION_METHODS.map((opt) => {
              const active = method === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  disabled={busy}
                  aria-pressed={active}
                  onClick={() => setMethod(opt.value)}
                  className={`min-h-[44px] rounded-xl border px-3 py-2 text-xs font-bold transition ${
                    active
                      ? "border-[#0F172A] bg-[#0F172A] text-[#A3E635]"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </fieldset>

        {hasVariance && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5">
            <div className="flex items-start gap-2 text-xs font-semibold text-amber-950">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <span>
                Variance of{" "}
                <strong className="tabular-nums">
                  {variancePaise > 0 ? "+" : "−"}
                  {formatPaiseInr(Math.abs(variancePaise))}
                </strong>{" "}
                from remaining due. A reason is mandatory for the receipt and
                ledger.
              </span>
            </div>
            <label
              htmlFor="staff-variance-reason"
              className="mt-2.5 block text-xs font-bold text-amber-950"
            >
              Variance reason (min 3 chars)
            </label>
            <textarea
              id="staff-variance-reason"
              value={varianceReason}
              onChange={(e) => setVarianceReason(e.target.value)}
              rows={2}
              maxLength={400}
              disabled={busy}
              placeholder="e.g., Agreed discount for rain interruption"
              className="mt-1.5 w-full rounded-xl border border-amber-300 bg-white px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#0F172A]"
            />
          </div>
        )}

        {error && (
          <p
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
          >
            {error}
          </p>
        )}

        <div className="flex flex-wrap justify-end gap-2.5 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !parsedValidation.ok || !method || !varianceValid}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#A3E635] px-4 py-2 text-sm font-bold text-[#0F172A] hover:bg-[#84CC16] disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="h-4 w-4" />
            )}
            Complete &amp; Issue Receipt
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function NoShowBookingModal({
  booking,
  venueTimezone,
  onClose,
  onSuccess,
}: ActionBaseProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!booking) return null;

  const hasPaidFee =
    booking.reservationFeeStatus === "PAID" && booking.reservationFeePaise > 0;

  async function handleConfirm() {
    if (!booking || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/staff/bookings/${booking.id}/no-show`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = await safeParseJson(res);
      if (!res.ok) {
        setError(
          typeof data.error === "string"
            ? data.error
            : "Could not mark booking as no-show."
        );
        return;
      }
      onSuccess(
        `Marked ${booking.bookingCode} as NO_SHOW. Ground allocation released.`
      );
      onClose();
    } catch (err) {
      setError(
        formatStaffErrorMessage(err, "Could not mark booking as no-show.")
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open={Boolean(booking)}
      title={`Mark ${booking.bookingCode} as No-Show?`}
      description={`${booking.customerName} · ${formatStaffDateLabel(booking.businessDate)} · ${formatSlotTimeRange(booking.startAt, booking.endAt, booking.venueTimezone || venueTimezone)}`}
      confirmLabel="Mark No-Show"
      cancelLabel="Cancel"
      tone="danger"
      busy={busy}
      onConfirm={() => void handleConfirm()}
      onCancel={onClose}
    >
      <div className="space-y-3 text-xs text-slate-700">
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-amber-950">
          <p className="font-bold">Operational consequences</p>
          <ul className="mt-1 list-disc space-y-1 pl-4">
            <li>Only allowed after the venue&apos;s late-arrival grace period ends.</li>
            <li>Releases the reserved ground slot immediately.</li>
            <li>
              {hasPaidFee
                ? `Paid reservation fee (${formatPaiseInr(booking.reservationFeePaise)}) is forfeited per disclosed terms.`
                : "No-show warning is recorded against the customer account."}
            </li>
          </ul>
        </div>
        {error && (
          <p
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 font-medium text-rose-800"
          >
            {error}
          </p>
        )}
      </div>
    </ConfirmDialog>
  );
}
