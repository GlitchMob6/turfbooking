"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ReceiptText,
  Star,
} from "lucide-react";
import { formatINR } from "@/lib/utils";
import { Modal } from "@/components/ui/Modal";
import {
  DISPUTE_STATUS_LABEL,
  formatTimestampInTz,
  type CustomerBookingItem,
} from "./bookingStatusMeta";

interface ReceiptRecord {
  id: string;
  bookingId: string;
  bookingCode: string;
  totalPaise: number;
  reservationFeePaise: number;
  remainingDuePaise: number;
  actualCollectedPaise: number;
  collectionMethod: string;
  variancePaise: number;
  varianceReason: string | null;
  customerAckStatus: "PENDING" | "ACKNOWLEDGED" | "DISPUTED";
  acknowledgedAt: string | null;
  issuedAt: string;
}

interface DisputeRecord {
  id: string;
  bookingId: string;
  category: string;
  description: string;
  status: string;
  resolutionNote: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export function ReceiptModal({
  booking,
  onClose,
  onAcknowledged,
  onOpenDispute,
}: {
  booking: CustomerBookingItem | null;
  onClose: () => void;
  onAcknowledged: () => void;
  onOpenDispute: (b: CustomerBookingItem) => void;
}) {
  const [receipt, setReceipt] = useState<ReceiptRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!booking) return;
    let active = true;
    const t = window.setTimeout(() => {
      void (async () => {
        setLoading(true);
        setError(null);
        setReceipt(null);
        try {
          const res = await fetch(
            `/api/marketplace/bookings/${booking.id}/receipt`,
            { cache: "no-store" }
          );
          const data = await res.json();
          if (!active) return;
          if (!res.ok) throw new Error(data.error || "Could not load receipt.");
          setReceipt(data.receipt as ReceiptRecord);
        } catch (err) {
          if (active) {
            setError(
              err instanceof Error ? err.message : "Could not load receipt."
            );
          }
        } finally {
          if (active) setLoading(false);
        }
      })();
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(t);
    };
  }, [booking]);

  async function handleAcknowledge() {
    if (!booking) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/marketplace/bookings/${booking.id}/receipt/acknowledge`,
        { method: "POST" }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Could not acknowledge receipt.");
      }
      setReceipt(data.receipt as ReceiptRecord);
      onAcknowledged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Acknowledgement failed.");
    } finally {
      setBusy(false);
    }
  }

  if (!booking) return null;

  return (
    <Modal
      open={Boolean(booking)}
      onClose={busy ? () => {} : onClose}
      title="Digital Receipt"
      description={`${booking.bookingCode} · ${booking.venueName || "Venue"}`}
      maxWidthClass="max-w-md"
    >
      {loading ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-6 w-6 animate-spin text-[#0F172A]" />
        </div>
      ) : error && !receipt ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error}
        </div>
      ) : receipt ? (
        <div className="space-y-4">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {error}
            </div>
          )}

          <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
              <ReceiptText className="h-4 w-4 text-[#4D7C0F]" />
              Issued {formatTimestampInTz(receipt.issuedAt, booking.venueTimezone)}
            </span>
            <span
              className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                receipt.customerAckStatus === "ACKNOWLEDGED"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : receipt.customerAckStatus === "DISPUTED"
                    ? "border-rose-200 bg-rose-50 text-rose-800"
                    : "border-amber-200 bg-amber-50 text-amber-900"
              }`}
            >
              {receipt.customerAckStatus === "ACKNOWLEDGED"
                ? "Confirmed"
                : receipt.customerAckStatus === "DISPUTED"
                  ? "Disputed"
                  : "Pending review"}
            </span>
          </div>

          <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 text-sm tabular-nums">
            <div className="flex justify-between">
              <span className="text-slate-600">Booking total</span>
              <span className="font-semibold text-[#0F172A]">
                {formatINR(receipt.totalPaise)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Advance fee deducted</span>
              <span className="font-semibold text-[#3F6212]">
                − {formatINR(receipt.reservationFeePaise)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Expected at ground</span>
              <span className="font-semibold text-[#0F172A]">
                {formatINR(receipt.remainingDuePaise)}
              </span>
            </div>
            <div className="flex justify-between border-t border-slate-100 pt-2 text-base font-extrabold text-[#0F172A]">
              <span>Actual collected ({receipt.collectionMethod})</span>
              <span>{formatINR(receipt.actualCollectedPaise)}</span>
            </div>
            {receipt.variancePaise !== 0 && (
              <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <p className="font-bold">
                  Variance: {receipt.variancePaise > 0 ? "+" : "−"}
                  {formatINR(Math.abs(receipt.variancePaise))}
                </p>
                {receipt.varianceReason && (
                  <p className="mt-0.5">{receipt.varianceReason}</p>
                )}
              </div>
            )}
          </div>

          {receipt.customerAckStatus === "ACKNOWLEDGED" &&
            receipt.acknowledgedAt && (
              <p className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                You confirmed this receipt on{" "}
                {formatTimestampInTz(receipt.acknowledgedAt, booking.venueTimezone)}.
              </p>
            )}

          <div className="flex flex-wrap justify-end gap-2.5 pt-1">
            {receipt.customerAckStatus === "PENDING" && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    onClose();
                    onOpenDispute(booking);
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-800 hover:bg-rose-100"
                >
                  <AlertTriangle className="h-4 w-4" />
                  Report a Problem
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleAcknowledge()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#A3E635] px-4 py-2 text-sm font-bold text-[#0F172A] hover:bg-[#84CC16] disabled:opacity-60"
                >
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                  Everything Looks Correct
                </button>
              </>
            )}
            {receipt.customerAckStatus !== "PENDING" && (
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] rounded-xl bg-[#0F172A] px-4 py-2 text-sm font-bold text-white"
              >
                Done
              </button>
            )}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

const DISPUTE_CATEGORIES = [
  { value: "AMOUNT_MISMATCH", label: "Amount collected mismatch" },
  { value: "RECEIPT_ERROR", label: "Incorrect receipt details" },
  { value: "REFUND_ISSUE", label: "Refund delayed or missing" },
  { value: "OTHER", label: "Other issue" },
] as const;

export function DisputeModal({
  booking,
  onClose,
  onSubmitted,
}: {
  booking: CustomerBookingItem | null;
  onClose: () => void;
  onSubmitted: () => void;
}) {
  const [items, setItems] = useState<DisputeRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [category, setCategory] =
    useState<(typeof DISPUTE_CATEGORIES)[number]["value"]>("AMOUNT_MISMATCH");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!booking) return;
    let active = true;
    const t = window.setTimeout(() => {
      void (async () => {
        setLoading(true);
        setError(null);
        setDescription("");
        try {
          const res = await fetch(
            `/api/marketplace/bookings/${booking.id}/disputes`,
            { cache: "no-store" }
          );
          const data = await res.json();
          if (!active) return;
          if (!res.ok) throw new Error(data.error || "Could not load disputes.");
          setItems((data.items as DisputeRecord[]) ?? []);
        } catch (err) {
          if (active) {
            setError(
              err instanceof Error ? err.message : "Could not load disputes."
            );
          }
        } finally {
          if (active) setLoading(false);
        }
      })();
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(t);
    };
  }, [booking]);

  const hasActive = items.some(
    (d) => d.status === "OPEN" || d.status === "UNDER_REVIEW"
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!booking) return;
    const trimmed = description.trim();
    if (trimmed.length < 10) {
      setError("Please enter at least 10 characters describing the issue.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/marketplace/bookings/${booking.id}/disputes`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ category, description: trimmed }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not submit dispute.");
      setDescription("");
      setItems((prev) => [data.dispute as DisputeRecord, ...prev]);
      onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit dispute.");
    } finally {
      setBusy(false);
    }
  }

  if (!booking) return null;

  return (
    <Modal
      open={Boolean(booking)}
      onClose={busy ? () => {} : onClose}
      title="Disputes & Support"
      description={`${booking.bookingCode} · Reviewed by BookYourPlay Admin`}
      maxWidthClass="max-w-lg"
    >
      {loading ? (
        <div className="flex justify-center py-8">
          <Loader2 className="h-6 w-6 animate-spin text-[#0F172A]" />
        </div>
      ) : (
        <div className="space-y-4">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
              {error}
            </div>
          )}

          {items.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Dispute History
              </h3>
              {items.map((d) => (
                <div
                  key={d.id}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-[#0F172A]">
                      {DISPUTE_CATEGORIES.find((c) => c.value === d.category)
                        ?.label ?? d.category}
                    </span>
                    <span className="rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-800">
                      {DISPUTE_STATUS_LABEL[d.status] ?? d.status}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-slate-700">{d.description}</p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Opened {formatTimestampInTz(d.createdAt, booking.venueTimezone)}
                  </p>
                  {d.resolutionNote && (
                    <div className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                      <p className="font-bold">Admin Resolution</p>
                      <p className="mt-0.5">{d.resolutionNote}</p>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {hasActive ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              An active dispute is already under review for this booking. BookYourPlay Admin will post the resolution here.
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
              <div>
                <label
                  htmlFor="dispute-category"
                  className="block text-xs font-bold text-slate-700"
                >
                  Issue Type
                </label>
                <select
                  id="dispute-category"
                  value={category}
                  onChange={(e) =>
                    setCategory(
                      e.target.value as (typeof DISPUTE_CATEGORIES)[number]["value"]
                    )
                  }
                  className="mt-1 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-[#0F172A] focus:border-[#0F172A] focus:outline-none"
                >
                  {DISPUTE_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="dispute-description"
                  className="block text-xs font-bold text-slate-700"
                >
                  Describe what went wrong (10–1000 chars)
                </label>
                <textarea
                  id="dispute-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  maxLength={1000}
                  rows={4}
                  placeholder="Share exact amounts, time, or details so our team can resolve this quickly."
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F172A] focus:outline-none"
                />
                <p className="mt-1 text-right text-[11px] text-slate-500 tabular-nums">
                  {description.trim().length}/1000
                </p>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={onClose}
                  className="min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#0F172A] px-4 py-2 text-sm font-bold text-white hover:bg-[#1E293B] disabled:opacity-60"
                >
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                  Submit Dispute
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </Modal>
  );
}

export function ReviewModal({
  booking,
  onClose,
  onSubmitted,
}: {
  booking: CustomerBookingItem | null;
  onClose: () => void;
  onSubmitted: () => void;
}) {
  if (!booking) return null;
  return (
    <ReviewModalContent
      key={booking.id}
      booking={booking}
      onClose={onClose}
      onSubmitted={onSubmitted}
    />
  );
}

function ReviewModalContent({
  booking,
  onClose,
  onSubmitted,
}: {
  booking: CustomerBookingItem;
  onClose: () => void;
  onSubmitted: () => void;
}) {
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/marketplace/bookings/${booking.id}/review`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            rating,
            comment: comment.trim() || undefined,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not submit review.");
      onSubmitted();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit review.");
    } finally {
      setBusy(false);
    }
  }

  function handleStarKeyDown(e: React.KeyboardEvent, current: number) {
    if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      setRating(Math.min(5, current + 1));
    } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      setRating(Math.max(1, current - 1));
    }
  }

  return (
    <Modal
      open
      onClose={busy ? () => {} : onClose}
      title="Rate Your Play"
      description={`${booking.venueName || "Venue"} · Verified player review`}
      maxWidthClass="max-w-md"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
            {error}
          </div>
        )}

        <fieldset>
          <legend className="text-xs font-bold text-slate-700">
            Overall rating
          </legend>
          <div
            role="radiogroup"
            aria-label="Overall rating out of 5 stars"
            className="mt-2 flex gap-2"
          >
            {[1, 2, 3, 4, 5].map((value) => {
              const selected = value <= rating;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={rating === value}
                  tabIndex={rating === value ? 0 : -1}
                  aria-label={`${value} star${value === 1 ? "" : "s"}`}
                  onClick={() => setRating(value)}
                  onKeyDown={(e) => handleStarKeyDown(e, value)}
                  className={`inline-flex h-11 w-11 items-center justify-center rounded-xl border transition ${
                    selected
                      ? "border-[#0F172A] bg-[#A3E635] text-[#0F172A]"
                      : "border-slate-200 bg-white text-slate-400 hover:border-slate-400"
                  }`}
                >
                  <Star className={`h-5 w-5 ${selected ? "fill-current" : ""}`} />
                </button>
              );
            })}
          </div>
        </fieldset>

        <div>
          <label
            htmlFor="review-comment"
            className="block text-xs font-bold text-slate-700"
          >
            Comment (optional)
          </label>
          <textarea
            id="review-comment"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={1000}
            rows={3}
            placeholder="How was the pitch condition, lighting, and staff experience?"
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F172A] focus:outline-none"
          />
        </div>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#A3E635] px-4 py-2 text-sm font-bold text-[#0F172A] hover:bg-[#84CC16] disabled:opacity-60"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Submit Review
          </button>
        </div>
      </form>
    </Modal>
  );
}
