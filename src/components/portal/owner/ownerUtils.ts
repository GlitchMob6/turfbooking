import { resolveCanApproveForVenue } from "@/components/marketplace/OwnerPortalClient";
import {
  formatBookingTime,
  formatRemainingDuration,
} from "@/components/marketplace/bookings/bookingStatusMeta";
import type {
  AssignedVenuePermission,
  OwnerBookingRow,
  OwnerPortalPermissions,
} from "./types";

export const DAY_OF_WEEK_LABELS: Record<number, string> = {
  0: "Sunday",
  1: "Monday",
  2: "Tuesday",
  3: "Wednesday",
  4: "Thursday",
  5: "Friday",
  6: "Saturday",
};

export function formatPaiseInr(paise: number): string {
  const safe = Number.isFinite(paise) ? paise : 0;
  const rupees = safe / 100;
  return `₹${rupees.toLocaleString("en-IN", {
    minimumFractionDigits: safe % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatSlotTimeRange(
  startIso: string,
  endIso: string,
  timezone: string
): string {
  return `${formatBookingTime(startIso, timezone)} to ${formatBookingTime(endIso, timezone)}`;
}

export function minuteToHHMM(minute: number): string {
  const norm = ((Math.round(minute) % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const m = norm % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function formatMinuteLabel12h(minute: number): string {
  const norm = ((Math.round(minute) % 1440) + 1440) % 1440;
  const h24 = Math.floor(norm / 60);
  const m = norm % 60;
  const period = h24 >= 12 ? "pm" : "am";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const suffix = minute >= 1440 ? " (+1d)" : "";
  return `${h12}:${String(m).padStart(2, "0")}${period}${suffix}`;
}

export function parseRupeesToPaise(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

export interface ApprovalCountdownState {
  expired: boolean;
  label: string;
  remainingMs: number;
  urgent: boolean;
}

export function getApprovalCountdown(
  booking: Pick<OwnerBookingRow, "status" | "approvalDeadlineAt" | "isApprovalExpired">,
  nowMs: number
): ApprovalCountdownState | null {
  if (booking.status !== "PENDING_APPROVAL") return null;
  if (!booking.approvalDeadlineAt) {
    return booking.isApprovalExpired
      ? { expired: true, label: "Expired", remainingMs: 0, urgent: true }
      : null;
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

export function shouldApplyScopedResponse(params: {
  requestId: number;
  latestRequestId: number;
  requestedVenueId: string;
  activeVenueId: string;
}): boolean {
  return (
    params.requestId === params.latestRequestId &&
    Boolean(params.requestedVenueId) &&
    params.requestedVenueId === params.activeVenueId
  );
}

export function formatActionErrorMessage(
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
    return data && typeof data === "object"
      ? (data as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function resolveOwnerPortalPermissions(params: {
  role: string;
  venueId: string;
  assignedVenues: AssignedVenuePermission[] | null | undefined;
  canViewOwnerFinance?: boolean;
}): OwnerPortalPermissions {
  const isSuperAdmin = params.role === "SUPER_ADMIN";
  const isOwner = params.role === "OWNER";
  const canApprove = resolveCanApproveForVenue(params);

  if (isSuperAdmin || isOwner) {
    return {
      canApprove: true,
      canManageBookings: true,
      canCheckIn: true,
      canCollect: true,
      canMarkNoShow: true,
      canManageVenue: true,
      canManageSchedules: true,
      canManagePricing: true,
      canViewTeam: true,
      // UI-M3: Never assume role=OWNER alone grants financial access (delegated OWNERs lack owner finance).
      // Fail closed unless the server explicitly returned canViewOwnerFinance: true (SUPER_ADMIN always allowed).
      canViewFinance: isSuperAdmin || params.canViewOwnerFinance === true,
      isSuperAdmin,
      isOwner,
    };
  }

  const assignment = Array.isArray(params.assignedVenues)
    ? params.assignedVenues.find(
        (a) => a && typeof a === "object" && a.venueId === params.venueId
      )
    : undefined;
  const perms =
    assignment && Array.isArray(assignment.permissions)
      ? assignment.permissions
      : [];
  const has = (p: string) => perms.includes(p);

  return {
    canApprove,
    canManageBookings: has("bookings.manage"),
    canCheckIn: has("checkin.qr"),
    canCollect: has("collections.record"),
    canMarkNoShow: has("noshow.mark"),
    canManageVenue: false,
    canManageSchedules: has("schedules.manage"),
    canManagePricing: has("pricing.manage"),
    canViewTeam: has("staff.manage"),
    canViewFinance: false,
    isSuperAdmin: false,
    isOwner: false,
  };
}

/**
 * Neutralizes spreadsheet formula injection (OWASP CSV injection defense)
 * and properly quotes RFC 4180 CSV cells.
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw =
    value === null || value === undefined
      ? ""
      : value instanceof Date
        ? value.toISOString()
        : String(value);
  const needsPrefix = /^[=+\-@\t\r]/.test(raw);
  const safe = needsPrefix ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCsvDocument(
  headers: string[],
  rows: unknown[][]
): string {
  const lines = [
    headers.map(sanitizeCsvCell).join(","),
    ...rows.map((row) => row.map(sanitizeCsvCell).join(",")),
  ];
  return `${lines.join("\r\n")}\r\n`;
}

export function downloadCsvFile(
  filename: string,
  headers: string[],
  rows: unknown[][]
): void {
  const csv = buildCsvDocument(headers, rows);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
