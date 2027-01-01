import {
  FEE_STATUS_LABEL,
  formatBookingDate,
  formatBookingTime,
  formatRemainingDuration,
  formatTimestampInTz,
  getStatusMeta,
  type StatusMeta,
} from "@/components/marketplace/bookings/bookingStatusMeta";
import type {
  StaffAssignedVenue,
  StaffBookingAction,
  StaffBookingRow,
  StaffLookupResult,
  StaffOperationalCounts,
  StaffStatusFilter,
  StaffVenuePermissions,
} from "./types";

export const BYT1_QR_REGEX = /^BYT1:([A-Z0-9-]{4,32}):([A-Za-z0-9_-]{12})$/;
export const MANUAL_BOOKING_CODE_REGEX = /^[A-Z0-9-]{4,32}$/;

/** Matches POST /api/staff/bookings/[id]/complete Zod cap (₹10,00,000). */
export const MAX_COLLECTED_AMOUNT_PAISE = 100_000_000;

const EMPTY_PERMISSIONS: StaffVenuePermissions = {
  canViewBookings: false,
  canApprove: false,
  canManageBookings: false,
  canCheckIn: false,
  canCollect: false,
  canMarkNoShow: false,
  canCreateOffline: false,
};

export const STAFF_STATUS_FILTER_OPTIONS: ReadonlyArray<{
  value: StaffStatusFilter;
  label: string;
}> = [
  { value: "ALL", label: "All Statuses" },
  { value: "PENDING_PAYMENT", label: "Payment Pending" },
  { value: "PENDING_APPROVAL", label: "Awaiting Approval" },
  { value: "APPROVED", label: "Approved" },
  { value: "ATTENDANCE_CONFIRMED", label: "Attendance Confirmed" },
  { value: "CHECKED_IN", label: "Checked In" },
  { value: "COMPLETED", label: "Completed" },
  { value: "NO_SHOW", label: "No Show" },
  { value: "REJECTED", label: "Declined by Venue" },
  { value: "APPROVAL_EXPIRED", label: "Approval Expired" },
  { value: "CANCELLED_BY_CUSTOMER", label: "Cancelled by Customer" },
  { value: "AUTO_CANCELLED_NO_CONFIRM", label: "Auto-Cancelled" },
  { value: "CANCELLED_BY_VENUE", label: "Cancelled by Venue" },
  { value: "PAYMENT_FAILED", label: "Payment Failed" },
];

const CANCELLED_OR_NO_SHOW_STATUSES = new Set([
  "REJECTED",
  "APPROVAL_EXPIRED",
  "CANCELLED_BY_CUSTOMER",
  "AUTO_CANCELLED_NO_CONFIRM",
  "CANCELLED_BY_VENUE",
  "NO_SHOW",
  "PAYMENT_FAILED",
]);

/**
 * Pure, fail-closed permission resolver for the Ground Staff Portal.
 * - Grants permissions ONLY when role === "STAFF" and matching active assignment(s)
 *   for venueId explicitly include the exact permission key.
 * - Never derives bookings.approve from bookings.view.
 * - Deterministic duplicate-row policy: backend assertVenuePermission() currently
 *   reads only the first matching active assignment row, so if conflicting duplicate
 *   active rows exist for the same venueId, this helper computes their INTERSECTION
 *   (fail closed — never enables an action that one matching row could reject).
 * - Absent, empty, non-array, or malformed permissions always fail closed.
 */
export function resolveStaffVenuePermissions(params: {
  role: string;
  venueId: string;
  assignedVenues: StaffAssignedVenue[] | null | undefined;
}): StaffVenuePermissions {
  if (params.role !== "STAFF") {
    return { ...EMPTY_PERMISSIONS };
  }
  if (!params.venueId || !Array.isArray(params.assignedVenues)) {
    return { ...EMPTY_PERMISSIONS };
  }

  const matchingRows = params.assignedVenues.filter(
    (row) => row && typeof row === "object" && row.venueId === params.venueId
  );
  if (matchingRows.length === 0) {
    return { ...EMPTY_PERMISSIONS };
  }

  const perRowSets: Set<string>[] = [];
  for (const row of matchingRows) {
    if (!Array.isArray(row.permissions)) {
      // Any malformed matching assignment row fails closed.
      return { ...EMPTY_PERMISSIONS };
    }
    const rowSet = new Set<string>();
    for (const key of row.permissions) {
      if (typeof key === "string") {
        rowSet.add(key);
      }
    }
    perRowSets.push(rowSet);
  }

  const [firstSet, ...restSets] = perRowSets;
  const hasAll = (perm: string) =>
    firstSet!.has(perm) && restSets.every((s) => s.has(perm));

  return {
    canViewBookings: hasAll("bookings.view"),
    canApprove: hasAll("bookings.approve"),
    canManageBookings: hasAll("bookings.manage"),
    canCheckIn: hasAll("checkin.qr"),
    canCollect: hasAll("collections.record"),
    canMarkNoShow: hasAll("noshow.mark"),
    canCreateOffline: hasAll("offline.create"),
  };
}

/**
 * Formats integer paise into Indian Rupee display string.
 * Non-finite inputs safely render as ₹0.
 */
export function formatPaiseInr(paise: number): string {
  const safe = Number.isFinite(paise) ? Math.round(paise) : 0;
  const rupees = safe / 100;
  return `₹${rupees.toLocaleString("en-IN", {
    minimumFractionDigits: safe % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Strictly parses a non-negative rupee input string into integer paise
 * without IEEE-754 floating-point rounding drift (e.g. "19.99" -> 1999).
 * Rejects negatives, >2 decimal places, scientific notation, and non-numeric input.
 */
export function parseRupeesToPaise(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (!match) return null;
  const whole = Number(match[1]);
  const fracStr = (match[2] ?? "").padEnd(2, "0");
  const frac = Number(fracStr);
  const paise = whole * 100 + frac;
  if (!Number.isSafeInteger(paise) || paise < 0) return null;
  return paise;
}

/**
 * Validates collected rupee input against strict parsing AND the backend
 * collection maximum (100,000,000 paise / ₹10,00,000).
 */
export function validateCollectedAmountPaise(
  input: string
): { ok: true; paise: number } | { ok: false; error: string } {
  const paise = parseRupeesToPaise(input);
  if (paise === null) {
    return {
      ok: false,
      error: "Enter a valid non-negative rupee amount (up to 2 decimal places).",
    };
  }
  if (paise > MAX_COLLECTED_AMOUNT_PAISE) {
    return {
      ok: false,
      error: `Collected amount cannot exceed ${formatPaiseInr(MAX_COLLECTED_AMOUNT_PAISE)}.`,
    };
  }
  return { ok: true, paise };
}

/**
 * Computes expected venue collection matching booking-lifecycle.ts:
 * only a PAID reservation fee is deducted from totalPaise.
 */
export function computeExpectedRemainingPaise(
  booking: Pick<
    StaffBookingRow,
    "totalPaise" | "reservationFeePaise" | "reservationFeeStatus"
  >
): number {
  const feeDeducted =
    booking.reservationFeeStatus === "PAID"
      ? Math.max(0, booking.reservationFeePaise)
      : 0;
  return Math.max(0, booking.totalPaise - feeDeducted);
}

export function getStaffBookingStatusMeta(status: string): StatusMeta {
  return getStatusMeta(status);
}

export function getStaffFeeStatusLabel(feeStatus: string): string {
  return FEE_STATUS_LABEL[feeStatus] ?? feeStatus.replace(/_/g, " ");
}

export function formatSlotTimeRange(
  startIso: string,
  endIso: string,
  timezone: string
): string {
  return `${formatBookingTime(startIso, timezone)} to ${formatBookingTime(endIso, timezone)}`;
}

export function formatStaffDateLabel(dateStr: string): string {
  return formatBookingDate(dateStr);
}

export function formatStaffTimestamp(iso: string, timezone: string): string {
  return formatTimestampInTz(iso, timezone);
}

/**
 * Returns YYYY-MM-DD in the given IANA venue timezone (falls back to Asia/Kolkata).
 */
export function getTodayDateInTimezone(
  timezone: string,
  now: Date = new Date()
): string {
  const safeTz = timezone || "Asia/Kolkata";
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: safeTz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  }
}

export interface StaffApprovalCountdown {
  expired: boolean;
  label: string;
  remainingMs: number;
  urgent: boolean;
}

export function getStaffApprovalCountdown(
  booking: Pick<StaffBookingRow, "status" | "approvalDeadlineAt">,
  nowMs: number
): StaffApprovalCountdown | null {
  if (booking.status !== "PENDING_APPROVAL" || !booking.approvalDeadlineAt) {
    return null;
  }
  const deadlineMs = new Date(booking.approvalDeadlineAt).getTime();
  if (!Number.isFinite(deadlineMs)) return null;
  const remainingMs = deadlineMs - nowMs;
  if (remainingMs <= 0) {
    return { expired: true, label: "Expired", remainingMs: 0, urgent: true };
  }
  return {
    expired: false,
    label: formatRemainingDuration(remainingMs),
    remainingMs,
    urgent: remainingMs <= 5 * 60_000,
  };
}

export function isStaffApprovalExpired(
  booking: Pick<StaffBookingRow, "status" | "approvalDeadlineAt">,
  nowMs: number
): boolean {
  const cd = getStaffApprovalCountdown(booking, nowMs);
  return cd?.expired === true;
}

export function computeStaffOperationalCounts(
  rows: ReadonlyArray<Pick<StaffBookingRow, "status">>
): StaffOperationalCounts {
  const counts: StaffOperationalCounts = {
    total: rows.length,
    pendingApproval: 0,
    awaitingCheckIn: 0,
    checkedIn: 0,
    completed: 0,
    noShowOrCancelled: 0,
  };
  for (const row of rows) {
    if (row.status === "PENDING_APPROVAL") {
      counts.pendingApproval += 1;
    } else if (
      row.status === "APPROVED" ||
      row.status === "ATTENDANCE_CONFIRMED"
    ) {
      counts.awaitingCheckIn += 1;
    } else if (row.status === "CHECKED_IN") {
      counts.checkedIn += 1;
    } else if (row.status === "COMPLETED") {
      counts.completed += 1;
    } else if (CANCELLED_OR_NO_SHOW_STATUSES.has(row.status)) {
      counts.noShowOrCancelled += 1;
    }
  }
  return counts;
}

export type ParsedStaffLookupInput =
  | { kind: "qr"; qrPayload: string; bookingCode: string }
  | { kind: "code"; bookingCode: string }
  | { kind: "invalid"; reason: string };

/**
 * Strictly parses untrusted QR scanner or manual booking-code input.
 * Rejects URLs, HTML, and malformed strings before hitting the backend.
 * Client format validation is a UX guard only; HMAC verification happens server-side.
 */
export function parseStaffLookupInput(rawInput: string): ParsedStaffLookupInput {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { kind: "invalid", reason: "Enter a booking code or scan a BYT1 QR pass." };
  }
  if (/^https?:\/\//i.test(trimmed) || /[<>]/.test(trimmed)) {
    return { kind: "invalid", reason: "Unrecognized QR format. Expected a BookYourPlay BYT1 pass." };
  }

  const qrMatch = BYT1_QR_REGEX.exec(trimmed);
  if (qrMatch) {
    return {
      kind: "qr",
      qrPayload: trimmed,
      bookingCode: qrMatch[1]!,
    };
  }

  if (trimmed.toUpperCase().startsWith("BYT1:")) {
    return { kind: "invalid", reason: "Invalid or incomplete BYT1 QR pass." };
  }

  const upper = trimmed.toUpperCase();
  if (MANUAL_BOOKING_CODE_REGEX.test(upper)) {
    return { kind: "code", bookingCode: upper };
  }

  return {
    kind: "invalid",
    reason: "Booking code must be 4–32 letters, numbers, or hyphens.",
  };
}

export type CheckInEligibilityState =
  | "READY"
  | "TOO_EARLY"
  | "EXPIRED"
  | "ALREADY_CHECKED_IN"
  | "NOT_ELIGIBLE";

export interface CheckInWindowSummary {
  state: CheckInEligibilityState;
  label: string;
  detail: string;
  canCheckInNow: boolean;
}

export function getCheckInWindowSummary(
  lookup: Pick<StaffLookupResult, "booking" | "venueTimezone" | "checkInWindow">
): CheckInWindowSummary {
  const { booking, venueTimezone, checkInWindow } = lookup;
  if (checkInWindow.alreadyCheckedIn || booking.status === "CHECKED_IN") {
    return {
      state: "ALREADY_CHECKED_IN",
      label: "Already checked in",
      detail: booking.checkedInAt
        ? `Checked in at ${formatStaffTimestamp(booking.checkedInAt, venueTimezone)}.`
        : "This booking has already been checked in.",
      canCheckInNow: false,
    };
  }
  if (
    booking.status !== "APPROVED" &&
    booking.status !== "ATTENDANCE_CONFIRMED"
  ) {
    return {
      state: "NOT_ELIGIBLE",
      label: "Not eligible for check-in",
      detail: `Current status is ${getStatusMeta(booking.status).label}.`,
      canCheckInNow: false,
    };
  }
  if (checkInWindow.tooEarly) {
    return {
      state: "TOO_EARLY",
      label: "Too early to check in",
      detail: `Opens at ${formatStaffTimestamp(checkInWindow.earliestAt, venueTimezone)} (${checkInWindow.earlyWindowMinutes} min before start).`,
      canCheckInNow: false,
    };
  }
  if (checkInWindow.expired) {
    return {
      state: "EXPIRED",
      label: "Check-in window expired",
      detail: `Closed at ${formatStaffTimestamp(checkInWindow.latestAt, venueTimezone)}.`,
      canCheckInNow: false,
    };
  }
  return {
    state: "READY",
    label: "Ready for check-in",
    detail: `Open until ${formatStaffTimestamp(checkInWindow.latestAt, venueTimezone)}.`,
    canCheckInNow: checkInWindow.canCheckInNow,
  };
}

/**
 * Combines booking status, expiry, and granular Staff permissions for UI button gating.
 * Backend authorization remains authoritative.
 */
export function isStaffBookingActionAllowed(params: {
  booking: Pick<
    StaffBookingRow,
    "status" | "approvalDeadlineAt" | "checkedInAt"
  >;
  action: StaffBookingAction;
  permissions: StaffVenuePermissions;
  nowMs?: number;
}): boolean {
  const { booking, action, permissions, nowMs = Date.now() } = params;
  const eligibleForArrival =
    (booking.status === "APPROVED" ||
      booking.status === "ATTENDANCE_CONFIRMED") &&
    !booking.checkedInAt;

  switch (action) {
    case "approve":
      return (
        permissions.canApprove &&
        booking.status === "PENDING_APPROVAL" &&
        !isStaffApprovalExpired(booking, nowMs)
      );
    case "reject":
      return permissions.canApprove && booking.status === "PENDING_APPROVAL";
    case "check-in":
      return permissions.canCheckIn && eligibleForArrival;
    case "no-show":
      return permissions.canMarkNoShow && eligibleForArrival;
    case "complete":
      return permissions.canCollect && booking.status === "CHECKED_IN";
  }
}

export function shouldApplyStaffResponse(params: {
  requestId: number;
  latestRequestId: number;
  requestedVenueId: string;
  activeVenueId: string;
  requestedDate: string;
  activeDate: string;
}): boolean {
  return (
    params.requestId === params.latestRequestId &&
    Boolean(params.requestedVenueId) &&
    params.requestedVenueId === params.activeVenueId &&
    params.requestedDate === params.activeDate
  );
}

export function formatStaffErrorMessage(
  err: unknown,
  fallback: string
): string {
  if (err instanceof DOMException && err.name === "AbortError") {
    return "";
  }
  if (err instanceof TypeError) {
    return "Network error. Please check your connection and try again.";
  }
  if (err instanceof Error) {
    const msg = err.message.trim();
    if (!msg) return fallback;
    if (/failed to fetch|networkerror|load failed/i.test(msg)) {
      return "Network error. Please check your connection and try again.";
    }
    if (msg.includes("\n") || /stack|select\s+.*from|insert\s+into/i.test(msg)) {
      return fallback;
    }
    return msg.slice(0, 200);
  }
  return fallback;
}

export async function safeParseJson(
  res: Response
): Promise<Record<string, unknown>> {
  try {
    const data = await res.json();
    return data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
