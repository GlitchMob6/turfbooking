"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Check, Copy, Loader2, ShieldCheck } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import {
  formatBookingDate,
  formatBookingTime,
  type CustomerBookingItem,
} from "./bookingStatusMeta";

export function QrPassModal({
  booking,
  onClose,
}: {
  booking: CustomerBookingItem | null;
  onClose: () => void;
}) {
  const [qrState, setQrState] = useState<{
    forId: string;
    dataUrl: string | null;
    error: string | null;
  }>({ forId: "", dataUrl: null, error: null });
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    const payload = booking?.qrPayload ?? null;
    const bookingId = booking?.id ?? "";
    if (!payload || !bookingId) return;
    let active = true;

    QRCode.toDataURL(payload, {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 280,
      color: { dark: "#0F172A", light: "#FFFFFF" },
    })
      .then((url) => {
        if (active) setQrState({ forId: bookingId, dataUrl: url, error: null });
      })
      .catch(() => {
        if (active) {
          setQrState({
            forId: bookingId,
            dataUrl: null,
            error:
              "Could not render QR image. Use the booking code below at the ground.",
          });
        }
      });
    return () => {
      active = false;
    };
  }, [booking]);

  async function copyCode() {
    if (!booking) return;
    try {
      await navigator.clipboard.writeText(booking.bookingCode);
      setCopiedId(booking.id);
      window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Clipboard API may be unavailable on non-HTTPS dev contexts
    }
  }

  if (!booking) return null;

  const dataUrl = qrState.forId === booking.id ? qrState.dataUrl : null;
  const error = qrState.forId === booking.id ? qrState.error : null;
  const copied = copiedId === booking.id;

  const checkInOpen = new Date(
    new Date(booking.startAt).getTime() - 30 * 60_000
  ).toISOString();
  const checkInClose = new Date(
    new Date(booking.endAt).getTime() + booking.lateArrivalGraceMinutes * 60_000
  ).toISOString();

  return (
    <Modal
      open={Boolean(booking)}
      onClose={onClose}
      title="Check-In QR Pass"
      description={`${booking.venueName || "Venue"}${booking.packageName ? ` · ${booking.packageName}` : ""}`}
      maxWidthClass="max-w-sm"
    >
      <div className="flex flex-col items-center text-center">
        {booking.status === "CHECKED_IN" && (
          <p className="mb-3 w-full rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-900">
            Already checked in — this QR pass has been used.
          </p>
        )}
        <div className="flex h-[240px] w-[240px] items-center justify-center rounded-2xl border border-slate-200 bg-white p-3">
          {dataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={dataUrl}
              alt={`Check-in QR code for booking ${booking.bookingCode}`}
              className="h-full w-full object-contain"
            />
          ) : error ? (
            <p className="px-4 text-xs text-rose-700">{error}</p>
          ) : (
            <Loader2 className="h-7 w-7 animate-spin text-[#0F172A]" />
          )}
        </div>

        <div className="mt-4 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Manual Fallback Code
          </p>
          <div className="mt-1 flex items-center justify-center gap-2">
            <span className="font-mono text-lg font-extrabold tracking-wide text-[#0F172A]">
              {booking.bookingCode}
            </span>
            <button
              type="button"
              onClick={() => void copyCode()}
              aria-label={`Copy booking code ${booking.bookingCode}`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
            >
              {copied ? (
                <Check className="h-4 w-4 text-emerald-700" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
            </button>
          </div>
          <p role="status" aria-live="polite" className="sr-only">
            {copied ? "Booking code copied to clipboard" : ""}
          </p>
        </div>

        <div className="mt-3 w-full space-y-1 text-xs text-slate-600">
          <p className="font-semibold text-[#0F172A]">
            {formatBookingDate(booking.businessDate)} ·{" "}
            <span className="tabular-nums">
              {formatBookingTime(booking.startAt, booking.venueTimezone)} to{" "}
              {formatBookingTime(booking.endAt, booking.venueTimezone)}
            </span>
          </p>
          <p className="inline-flex items-center justify-center gap-1 text-[11px] text-slate-500">
            <ShieldCheck className="h-3.5 w-3.5 text-[#4D7C0F]" />
            Valid{" "}
            <span className="tabular-nums">
              {formatBookingTime(checkInOpen, booking.venueTimezone)} –{" "}
              {formatBookingTime(checkInClose, booking.venueTimezone)}
            </span>
          </p>
        </div>
      </div>
    </Modal>
  );
}
