"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { Html5Qrcode } from "html5-qrcode";
import {
  Camera,
  CameraOff,
  CheckCircle2,
  Loader2,
  QrCode,
  Search,
  ShieldAlert,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import {
  computeExpectedRemainingPaise,
  formatPaiseInr,
  formatSlotTimeRange,
  formatStaffDateLabel,
  formatStaffErrorMessage,
  getCheckInWindowSummary,
  getStaffBookingStatusMeta,
  getStaffFeeStatusLabel,
  parseStaffLookupInput,
  safeParseJson,
} from "./staffUtils";
import type { StaffLookupResult } from "./types";

interface QrCheckInModalProps {
  open: boolean;
  canCheckIn: boolean;
  initialBookingCode?: string | null;
  onClose: () => void;
  onCheckedIn: (message: string) => void;
}

type LookupSource =
  | { mode: "qr"; qrPayload: string }
  | { mode: "manual"; bookingCode: string };

function mapCameraErrorMessage(err: unknown): string {
  const name =
    err && typeof err === "object" && "name" in err
      ? String((err as { name?: unknown }).name)
      : "";
  const msg =
    err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const combined = `${name} ${msg}`;

  if (/NotAllowedError|PermissionDeniedError|permission/i.test(combined)) {
    return "Camera permission was denied. Allow camera access in your browser settings or use manual booking-code lookup below.";
  }
  if (/NotFoundError|DevicesNotFoundError|no camera|requested device not found/i.test(combined)) {
    return "No camera was found on this device. Use manual booking-code lookup below.";
  }
  if (/NotReadableError|TrackStartError|could not start video source/i.test(combined)) {
    return "Camera is currently in use by another app. Close it and retry, or use manual lookup below.";
  }
  return "Could not start the camera scanner on this browser. Use manual booking-code lookup below.";
}

export interface StoppableScanner {
  getState: () => number;
  stop: () => Promise<void>;
  clear: () => void;
}

/**
 * Idempotently stops and clears a scanner instance at most once.
 * Safe when called concurrently or after stream teardown / unmount.
 */
export async function stopScannerInstanceOnce(
  instance: StoppableScanner | null,
  stoppedSet: WeakSet<StoppableScanner>
): Promise<boolean> {
  if (!instance || stoppedSet.has(instance)) return false;
  stoppedSet.add(instance);
  try {
    const state = instance.getState();
    // Html5QrcodeScannerState.SCANNING === 2, PAUSED === 3
    if (state === 2 || state === 3) {
      await instance.stop();
    }
  } catch {
    // Ignore cleanup race if stream already ended.
  } finally {
    try {
      instance.clear();
    } catch {
      // Ignore DOM clear errors on unmount.
    }
  }
  return true;
}

export function QrCheckInModal({
  open,
  canCheckIn,
  initialBookingCode = null,
  onClose,
  onCheckedIn,
}: QrCheckInModalProps) {
  const rawId = useId();
  const scannerElementId = `byp-staff-qr-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const stoppedInstancesRef = useRef<WeakSet<StoppableScanner>>(new WeakSet());
  const mountedRef = useRef(true);
  const isOpenRef = useRef(open);
  const startingRef = useRef(false);
  const stoppingRef = useRef(false);
  const scanHandledRef = useRef(false);
  const lookupInFlightRef = useRef(false);
  const submitInFlightRef = useRef(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [codeInput, setCodeInput] = useState(initialBookingCode ?? "");
  const [manualReason, setManualReason] = useState("");
  const [lookupBusy, setLookupBusy] = useState(false);
  const [submitBusy, setSubmitBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lookup, setLookup] = useState<StaffLookupResult | null>(null);
  const [lookupSource, setLookupSource] = useState<LookupSource | null>(null);

  useEffect(() => {
    isOpenRef.current = open;
  }, [open]);

  const stopScanner = useCallback(async () => {
    const instance = scannerRef.current;
    scannerRef.current = null;
    if (!instance) {
      if (mountedRef.current) {
        setCameraActive(false);
        setCameraBusy(false);
      }
      return;
    }

    stoppingRef.current = true;
    try {
      await stopScannerInstanceOnce(instance, stoppedInstancesRef.current);
    } finally {
      stoppingRef.current = false;
      if (mountedRef.current) {
        setCameraActive(false);
        setCameraBusy(false);
      }
    }
  }, []);

  const performLookup = useCallback(
    async (rawInput: string) => {
      if (lookupInFlightRef.current) return;
      const parsed = parseStaffLookupInput(rawInput);
      if (parsed.kind === "invalid") {
        setError(parsed.reason);
        setLookup(null);
        setLookupSource(null);
        return;
      }

      lookupInFlightRef.current = true;
      setLookupBusy(true);
      setError(null);
      setLookup(null);
      setLookupSource(null);
      try {
        const res = await fetch("/api/staff/bookings/lookup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            parsed.kind === "qr"
              ? { qrPayload: parsed.qrPayload }
              : { bookingCode: parsed.bookingCode }
          ),
        });
        const data = await safeParseJson(res);
        if (!res.ok) {
          setError(
            typeof data.error === "string"
              ? data.error
              : "Could not verify this booking pass."
          );
          return;
        }
        if (!mountedRef.current) return;
        setLookup(data as unknown as StaffLookupResult);
        setLookupSource(
          parsed.kind === "qr"
            ? { mode: "qr", qrPayload: parsed.qrPayload }
            : { mode: "manual", bookingCode: parsed.bookingCode }
        );
      } catch (err) {
        if (mountedRef.current) {
          setError(
            formatStaffErrorMessage(err, "Could not verify this booking pass.")
          );
        }
      } finally {
        lookupInFlightRef.current = false;
        if (mountedRef.current) {
          setLookupBusy(false);
        }
      }
    },
    []
  );

  const startScanner = useCallback(async () => {
    if (startingRef.current || cameraActive || !open) return;
    if (
      typeof window === "undefined" ||
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      setCameraError(
        "Camera scanning is not supported on this browser. Use manual booking-code lookup below."
      );
      return;
    }

    startingRef.current = true;
    scanHandledRef.current = false;
    setCameraBusy(true);
    setCameraError(null);
    setError(null);

    let created: Html5Qrcode | null = null;
    const capturedStreams: MediaStream[] = [];
    const mediaDevices = navigator.mediaDevices;
    const origGetUserMedia =
      typeof mediaDevices.getUserMedia === "function"
        ? mediaDevices.getUserMedia.bind(mediaDevices)
        : null;
    let restoredGum = false;
    const restoreGum = () => {
      if (restoredGum || !origGetUserMedia) return;
      restoredGum = true;
      try {
        mediaDevices.getUserMedia = origGetUserMedia;
      } catch {
        // Ignore read-only mediaDevices edge cases.
      }
    };
    const stopCapturedStreams = () => {
      for (const stream of capturedStreams) {
        try {
          for (const track of stream.getTracks()) {
            track.stop();
          }
        } catch {
          // Ignore track stop errors.
        }
      }
      capturedStreams.length = 0;
    };

    try {
      const { Html5Qrcode: Html5QrcodeClass, Html5QrcodeSupportedFormats } =
        await import("html5-qrcode");
      if (!mountedRef.current || !isOpenRef.current) return;

      if (origGetUserMedia) {
        try {
          mediaDevices.getUserMedia = async (constraints) => {
            const stream = await origGetUserMedia(constraints);
            capturedStreams.push(stream);
            if (!mountedRef.current || !isOpenRef.current) {
              stopCapturedStreams();
            }
            return stream;
          };
        } catch {
          // Proceed normally if browser forbids wrapping getUserMedia.
        }
      }

      created = new Html5QrcodeClass(scannerElementId, {
        formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
        useBarCodeDetectorIfSupported: true,
        verbose: false,
      });
      scannerRef.current = created;

      const scanConfig = {
        fps: 10,
        qrbox: { width: 220, height: 220 },
        aspectRatio: 1.0,
      };
      const onDecodeSuccess = (decodedText: string) => {
        if (scanHandledRef.current || !mountedRef.current) return;
        scanHandledRef.current = true;
        void stopScanner().then(() => {
          if (mountedRef.current) {
            void performLookup(decodedText);
          }
        });
      };
      const onDecodeError = () => {
        // Per-frame non-match is normal during live scanning.
      };

      try {
        await created.start(
          { facingMode: "environment" },
          scanConfig,
          onDecodeSuccess,
          onDecodeError
        );
      } catch (primaryErr) {
        const name =
          primaryErr && typeof primaryErr === "object" && "name" in primaryErr
            ? String((primaryErr as { name?: unknown }).name)
            : "";
        const msg =
          primaryErr instanceof Error
            ? primaryErr.message
            : typeof primaryErr === "string"
              ? primaryErr
              : "";
        if (!/OverconstrainedError|NotFoundError/i.test(`${name} ${msg}`)) {
          throw primaryErr;
        }
        const cameras = await Html5QrcodeClass.getCameras();
        if (!cameras.length) throw primaryErr;
        await created.start(
          cameras[0]!.id,
          scanConfig,
          onDecodeSuccess,
          onDecodeError
        );
      }

      if (!mountedRef.current || !isOpenRef.current) {
        if (scannerRef.current === created) {
          scannerRef.current = null;
        }
        stopCapturedStreams();
        await stopScannerInstanceOnce(created, stoppedInstancesRef.current);
        return;
      }
      setCameraActive(true);
    } catch (err) {
      if (created) {
        if (scannerRef.current === created) {
          scannerRef.current = null;
        }
        stopCapturedStreams();
        await stopScannerInstanceOnce(created, stoppedInstancesRef.current);
      } else if (!mountedRef.current || !isOpenRef.current) {
        stopCapturedStreams();
      }
      if (mountedRef.current && isOpenRef.current) {
        setCameraError(mapCameraErrorMessage(err));
      }
    } finally {
      restoreGum();
      startingRef.current = false;
      if (mountedRef.current) {
        setCameraBusy(false);
      }
    }
  }, [cameraActive, open, performLookup, scannerElementId, stopScanner]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      void stopScanner();
    };
  }, [stopScanner]);

  useEffect(() => {
    if (!open) {
      void stopScanner();
      return;
    }
    scanHandledRef.current = false;
    if (initialBookingCode) {
      const t = window.setTimeout(() => {
        void performLookup(initialBookingCode);
      }, 0);
      return () => window.clearTimeout(t);
    }
  }, [open, initialBookingCode, performLookup, stopScanner]);

  function handleClose() {
    if (submitBusy) return;
    void stopScanner();
    onClose();
  }

  async function handleManualLookup(e: React.FormEvent) {
    e.preventDefault();
    if (lookupBusy || submitBusy) return;
    await stopScanner();
    await performLookup(codeInput);
  }

  async function handleConfirmCheckIn() {
    if (!lookup || !lookupSource || !canCheckIn || submitInFlightRef.current) {
      return;
    }
    const windowSummary = getCheckInWindowSummary(lookup);
    if (!windowSummary.canCheckInNow) return;

    const trimmedReason = manualReason.trim();
    if (lookupSource.mode === "manual" && trimmedReason.length < 3) {
      setError(
        "Enter a meaningful manual fallback reason (at least 3 characters)."
      );
      return;
    }

    submitInFlightRef.current = true;
    setSubmitBusy(true);
    setError(null);
    try {
      const payload =
        lookupSource.mode === "qr"
          ? { qrPayload: lookupSource.qrPayload }
          : {
              manualOverride: true,
              bookingCode: lookupSource.bookingCode,
              reason: trimmedReason,
            };

      const res = await fetch(
        `/api/staff/bookings/${lookup.booking.id}/check-in`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      const data = await safeParseJson(res);
      if (!res.ok) {
        setError(
          typeof data.error === "string"
            ? data.error
            : "Check-in failed. Please verify the booking status and window."
        );
        return;
      }

      onCheckedIn(`Checked in ${lookup.booking.bookingCode}.`);
      void stopScanner();
      onClose();
    } catch (err) {
      setError(
        formatStaffErrorMessage(
          err,
          "Network error during check-in. Please retry."
        )
      );
    } finally {
      submitInFlightRef.current = false;
      if (mountedRef.current) {
        setSubmitBusy(false);
      }
    }
  }

  const windowSummary = lookup ? getCheckInWindowSummary(lookup) : null;
  const statusMeta = lookup
    ? getStaffBookingStatusMeta(lookup.booking.status)
    : null;
  const isManual = lookupSource?.mode === "manual";
  const manualReasonOk = !isManual || manualReason.trim().length >= 3;
  const canSubmitCheckIn =
    Boolean(lookup && windowSummary?.canCheckInNow && canCheckIn) &&
    manualReasonOk &&
    !submitBusy;

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Scan QR Pass or Verify Code"
      description="Verify a player's booking pass before checking them in at the ground."
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4">
        {!canCheckIn ? (
          <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-800">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Your role assignment does not include{" "}
              <code className="font-semibold">checkin.qr</code> for this venue.
            </span>
          </div>
        ) : (
          <>
            {/* Camera QR scanner — permission requested ONLY when user clicks Start */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                  <QrCode className="h-4 w-4 text-[#4D7C0F]" />
                  Camera Scanner
                </div>
                {cameraActive ? (
                  <button
                    type="button"
                    onClick={() => void stopScanner()}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3.5 py-2 text-xs font-bold text-rose-700 hover:bg-rose-50"
                  >
                    <CameraOff className="h-4 w-4" /> Stop Camera
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={cameraBusy || lookupBusy || submitBusy}
                    onClick={() => void startScanner()}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#0F172A] px-3.5 py-2 text-xs font-bold text-[#A3E635] hover:bg-[#1E293B] disabled:opacity-50"
                  >
                    {cameraBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Camera className="h-4 w-4" />
                    )}
                    {cameraBusy ? "Starting..." : "Start Camera Scan"}
                  </button>
                )}
              </div>

              <div
                id={scannerElementId}
                className={`mt-3 overflow-hidden rounded-xl bg-[#0F172A] ${
                  cameraActive || cameraBusy ? "min-h-[240px]" : "hidden"
                }`}
              />

              {cameraError && (
                <p
                  role="alert"
                  className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950"
                >
                  {cameraError}
                </p>
              )}
              {!cameraActive && !cameraBusy && !cameraError && (
                <p className="mt-2 text-xs text-slate-600">
                  Camera access is only requested when you tap Start Camera Scan.
                </p>
              )}
            </div>

            {/* Manual booking-code fallback */}
            <form
              onSubmit={(e) => void handleManualLookup(e)}
              className="space-y-2"
            >
              <label
                htmlFor="staff-manual-code"
                className="block text-xs font-bold uppercase tracking-wide text-slate-700"
              >
                Manual booking code lookup
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id="staff-manual-code"
                  type="text"
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value)}
                  disabled={lookupBusy || submitBusy}
                  placeholder="e.g., GP-270810-AB23"
                  autoComplete="off"
                  className="min-h-[44px] flex-1 rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm uppercase text-[#0F172A] outline-none focus:border-[#0F172A] focus:ring-2 focus:ring-[#A3E635]/50"
                />
                <button
                  type="submit"
                  disabled={lookupBusy || submitBusy || !codeInput.trim()}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-[#0F172A] hover:bg-slate-50 disabled:opacity-50"
                >
                  {lookupBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Search className="h-4 w-4" />
                  )}
                  Verify Code
                </button>
              </div>
            </form>

            {error && (
              <p
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
              >
                {error}
              </p>
            )}

            {/* Verified lookup result */}
            {lookup && windowSummary && statusMeta && (
              <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-sm font-extrabold text-[#0F172A]">
                      {lookup.booking.bookingCode}
                    </p>
                    <p className="text-sm font-semibold text-slate-900">
                      {lookup.booking.customerName}
                    </p>
                    {lookup.booking.customerPhone && (
                      <p className="text-xs text-slate-500">
                        {lookup.booking.customerPhone}
                      </p>
                    )}
                  </div>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${statusMeta.badgeClass}`}
                  >
                    {statusMeta.label}
                  </span>
                </div>

                <div className="grid gap-2 rounded-xl bg-slate-50 p-3 text-xs text-slate-700 sm:grid-cols-2">
                  <div>
                    <p className="text-slate-500">Ground / Package</p>
                    <p className="font-semibold text-[#0F172A]">
                      {lookup.packageName ?? "Assigned package"}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Slot</p>
                    <p className="font-semibold text-[#0F172A]">
                      {formatStaffDateLabel(lookup.booking.businessDate)} ·{" "}
                      {formatSlotTimeRange(
                        lookup.booking.startAt,
                        lookup.booking.endAt,
                        lookup.venueTimezone
                      )}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Payment</p>
                    <p className="font-semibold text-[#0F172A]">
                      {getStaffFeeStatusLabel(lookup.booking.reservationFeeStatus)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Remaining Due at Ground</p>
                    <p className="font-extrabold tabular-nums text-[#0F172A]">
                      {formatPaiseInr(computeExpectedRemainingPaise(lookup.booking))}
                    </p>
                  </div>
                </div>

                <div
                  className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                    windowSummary.state === "READY"
                      ? "border-lime-300 bg-lime-50 text-[#3F6212]"
                      : windowSummary.state === "TOO_EARLY"
                        ? "border-amber-200 bg-amber-50 text-amber-950"
                        : "border-rose-200 bg-rose-50 text-rose-800"
                  }`}
                >
                  <p className="font-bold">{windowSummary.label}</p>
                  <p className="mt-0.5">{windowSummary.detail}</p>
                </div>

                {isManual && windowSummary.canCheckInNow && (
                  <div>
                    <label
                      htmlFor="staff-manual-reason"
                      className="block text-xs font-bold uppercase tracking-wide text-slate-700"
                    >
                      Manual fallback reason (required)
                    </label>
                    <input
                      id="staff-manual-reason"
                      type="text"
                      value={manualReason}
                      onChange={(e) => setManualReason(e.target.value)}
                      maxLength={240}
                      disabled={submitBusy}
                      placeholder="e.g., Camera damaged or player phone brightness unreadable"
                      className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-[#0F172A] outline-none focus:border-[#0F172A]"
                    />
                  </div>
                )}

                <div className="flex flex-wrap justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={submitBusy}
                    onClick={() => {
                      setLookup(null);
                      setLookupSource(null);
                      setManualReason("");
                      setError(null);
                      scanHandledRef.current = false;
                    }}
                    className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Scan Another
                  </button>
                  <button
                    type="button"
                    disabled={!canSubmitCheckIn}
                    onClick={() => void handleConfirmCheckIn()}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#A3E635] px-4 py-2 text-sm font-bold text-[#0F172A] hover:bg-[#84CC16] disabled:opacity-50"
                  >
                    {submitBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4" />
                    )}
                    Confirm Check-In
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
