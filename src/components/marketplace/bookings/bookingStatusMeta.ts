export type BookingTab = "upcoming" | "completed" | "past";

export interface CustomerBookingItem {
  id: string;
  bookingCode: string;
  venueId: string;
  venueName: string;
  venueSlug: string;
  venueTimezone: string;
  venueLocality: string;
  venueCity: string;
  packageId: string;
  packageName: string;
  lateArrivalGraceMinutes: number;
  businessDate: string;
  startAt: string;
  endAt: string;
  durationMinutes: number;
  status: string;
  checkoutExpiresAt: string | null;
  approvalDeadlineAt: string | null;
  skipAttendanceReminders: boolean;
  totalPaise: number;
  reservationFeePaise: number;
  reservationFeeStatus: string;
  remainingDuePaise: number;
  actualCollectedPaise: number | null;
  collectionStatus: string;
  disputeStatus: string;
  hasReceipt: boolean;
  receiptAckStatus: "PENDING" | "ACKNOWLEDGED" | "DISPUTED" | null;
  hasReview: boolean;
  openDisputeId: string | null;
  qrPayload: string | null;
  cancelPolicy?: Array<{ minHoursBefore: number; refundPercent: number }>;
  rejectedReason?: string | null;
  cancelledReason?: string | null;
}

export const UPCOMING_STATUSES = new Set([
  "PENDING_PAYMENT",
  "PENDING_APPROVAL",
  "APPROVED",
  "ATTENDANCE_CONFIRMED",
  "CHECKED_IN",
]);

export const COMPLETED_STATUSES = new Set(["COMPLETED"]);

export function getBookingTab(status: string): BookingTab {
  if (UPCOMING_STATUSES.has(status)) return "upcoming";
  if (COMPLETED_STATUSES.has(status)) return "completed";
  return "past";
}

export function filterBookingsByTab(
  items: CustomerBookingItem[],
  tab: BookingTab
): CustomerBookingItem[] {
  return items.filter((b) => getBookingTab(b.status) === tab);
}

export interface StatusMeta {
  label: string;
  badgeClass: string;
  hint: string;
}

export const BOOKING_STATUS_META: Record<string, StatusMeta> = {
  PENDING_PAYMENT: {
    label: "Payment Pending",
    badgeClass: "border-amber-200 bg-amber-50 text-amber-900",
    hint: "Complete your advance payment before the hold expires.",
  },
  PENDING_APPROVAL: {
    label: "Awaiting Approval",
    badgeClass: "border-sky-200 bg-sky-50 text-sky-900",
    hint: "Venue manager is reviewing your request. Full refund if declined.",
  },
  APPROVED: {
    label: "Approved",
    badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-900",
    hint: "Confirmed by the venue. Confirm attendance before play and bring your QR pass.",
  },
  ATTENDANCE_CONFIRMED: {
    label: "Attendance Confirmed",
    badgeClass: "border-lime-300 bg-lime-50 text-[#3F6212]",
    hint: "You're all set! Show your QR pass at the ground.",
  },
  CHECKED_IN: {
    label: "Checked In",
    badgeClass: "border-indigo-200 bg-indigo-50 text-indigo-900",
    hint: "Checked in at the ground. Enjoy your match!",
  },
  COMPLETED: {
    label: "Completed",
    badgeClass: "border-slate-300 bg-slate-100 text-slate-800",
    hint: "Match completed.",
  },
  REJECTED: {
    label: "Declined by Venue",
    badgeClass: "border-rose-200 bg-rose-50 text-rose-800",
    hint: "Any paid advance is queued for a 100% refund.",
  },
  APPROVAL_EXPIRED: {
    label: "Approval Expired",
    badgeClass: "border-rose-200 bg-rose-50 text-rose-800",
    hint: "Venue did not respond in time. Any paid advance is refunded 100%.",
  },
  CANCELLED_BY_CUSTOMER: {
    label: "Cancelled by You",
    badgeClass: "border-slate-200 bg-slate-100 text-slate-700",
    hint: "Booking cancelled.",
  },
  AUTO_CANCELLED_NO_CONFIRM: {
    label: "Auto-Cancelled",
    badgeClass: "border-rose-200 bg-rose-50 text-rose-800",
    hint: "Attendance was not confirmed 5 minutes before start.",
  },
  CANCELLED_BY_VENUE: {
    label: "Cancelled by Venue",
    badgeClass: "border-rose-200 bg-rose-50 text-rose-800",
    hint: "Any paid advance is queued for a 100% refund.",
  },
  NO_SHOW: {
    label: "No Show",
    badgeClass: "border-orange-200 bg-orange-50 text-orange-900",
    hint: "Marked as no-show by ground staff.",
  },
  PAYMENT_FAILED: {
    label: "Payment Failed",
    badgeClass: "border-rose-200 bg-rose-50 text-rose-800",
    hint: "Payment was not completed and the slot lock was released.",
  },
};

export function getStatusMeta(status: string): StatusMeta {
  return (
    BOOKING_STATUS_META[status] ?? {
      label: status.replace(/_/g, " "),
      badgeClass: "border-slate-200 bg-slate-100 text-slate-700",
      hint: "",
    }
  );
}

export const FEE_STATUS_LABEL: Record<string, string> = {
  NOT_REQUIRED: "Pay at ground",
  OPTIONAL_UNPAID: "Pay at ground",
  PENDING: "Fee unpaid",
  PAID: "Fee paid",
  REFUND_PENDING: "Refund pending",
  PARTIAL_REFUND: "Partial refund",
  REFUNDED: "Refunded (100%)",
  REFUNDED_FULL: "Refunded (100%)",
  REFUNDED_PARTIAL: "Partial refund",
  FORFEITED: "Fee forfeited",
  FAILED: "Fee failed",
};

/**
 * Formats venue cancellation policy tiers clearly (e.g. "24h+: 100% · 4h+: 50% · Under 4h: 0%").
 */
export function formatCancelTierSummary(
  tiers?: Array<{ minHoursBefore: number; refundPercent: number }> | null
): string {
  const effective =
    tiers && tiers.length > 0
      ? [...tiers].sort((a, b) => b.minHoursBefore - a.minHoursBefore)
      : [
          { minHoursBefore: 24, refundPercent: 100 },
          { minHoursBefore: 4, refundPercent: 50 },
          { minHoursBefore: 0, refundPercent: 0 },
        ];
  return effective
    .map((t, idx) => {
      if (t.minHoursBefore > 0) return `${t.minHoursBefore}h+: ${t.refundPercent}%`;
      const prev = effective[idx - 1];
      return prev && prev.minHoursBefore > 0
        ? `Under ${prev.minHoursBefore}h: ${t.refundPercent}%`
        : `Default: ${t.refundPercent}%`;
    })
    .join(" · ");
}

export const DISPUTE_STATUS_LABEL: Record<string, string> = {
  NONE: "",
  OPEN: "Dispute open",
  UNDER_REVIEW: "Under review",
  RESOLVED_NO_ADJUSTMENT: "Dispute closed",
  RESOLVED_ADJUSTED: "Resolved (adjusted)",
};

export function formatBookingDate(dateStr: string): string {
  const parts = dateStr.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return dateStr;
  }
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(parts[0]!, parts[1]! - 1, parts[2]!)));
}

export function formatBookingTime(iso: string, tz: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone: tz || "Asia/Kolkata",
    })
      .format(new Date(iso))
      .replace(/\s+/g, "")
      .toLowerCase();
  } catch {
    return new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone: "Asia/Kolkata",
    })
      .format(new Date(iso))
      .replace(/\s+/g, "")
      .toLowerCase();
  }
}

export function formatTimestampInTz(iso: string, tz: string): string {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone: tz || "Asia/Kolkata",
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toISOString();
  }
}

export interface CountdownTarget {
  label: string;
  targetMs: number;
  urgent: boolean;
}

export function getCountdownTarget(
  b: Pick<
    CustomerBookingItem,
    "status" | "checkoutExpiresAt" | "approvalDeadlineAt" | "startAt" | "skipAttendanceReminders"
  >,
  nowMs: number
): CountdownTarget | null {
  if (b.status === "PENDING_PAYMENT" && b.checkoutExpiresAt) {
    const targetMs = new Date(b.checkoutExpiresAt).getTime();
    return {
      label: "Payment hold expires in",
      targetMs,
      urgent: targetMs - nowMs <= 3 * 60_000,
    };
  }
  if (b.status === "PENDING_APPROVAL" && b.approvalDeadlineAt) {
    const targetMs = new Date(b.approvalDeadlineAt).getTime();
    return {
      label: "Approval window closes in",
      targetMs,
      urgent: targetMs - nowMs <= 5 * 60_000,
    };
  }
  if (b.status === "APPROVED" && !b.skipAttendanceReminders) {
    const targetMs = new Date(b.startAt).getTime() - 5 * 60_000;
    const diff = targetMs - nowMs;
    if (diff > 0 && diff <= 2 * 60 * 60_000) {
      return {
        label: "Confirm attendance within",
        targetMs,
        urgent: diff <= 15 * 60_000,
      };
    }
  }
  return null;
}

export function formatRemainingDuration(remainingMs: number): string {
  if (remainingMs <= 0) return "Refreshing…";
  const totalSec = Math.floor(remainingMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return `${hours}h ${String(mins).padStart(2, "0")}m`;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function isBookingReviewEligible(b: CustomerBookingItem): boolean {
  const paidStatuses = new Set(["COLLECTED", "COLLECTED_VARIANCE", "RESOLVED"]);
  return (
    b.status === "COMPLETED" &&
    paidStatuses.has(b.collectionStatus) &&
    !b.hasReview
  );
}

export function isBookingDisputeEligible(b: CustomerBookingItem): boolean {
  return (
    b.status !== "PENDING_PAYMENT" &&
    b.status !== "PAYMENT_FAILED"
  );
}

/**
 * Exposes "Report Issue" / "View Dispute" for all backend-eligible bookings that
 * either already have a dispute, are completed, or involved a paid/refunded/forfeited
 * reservation fee (e.g. REJECTED, APPROVAL_EXPIRED, CANCELLED_*, NO_SHOW refund issues).
 */
export function shouldShowReportIssueButton(b: CustomerBookingItem): boolean {
  if (!isBookingDisputeEligible(b)) return false;
  if (b.openDisputeId || b.disputeStatus !== "NONE") return true;
  if (b.status === "COMPLETED") return true;
  return (
    b.reservationFeePaise > 0 &&
    b.reservationFeeStatus !== "NOT_REQUIRED" &&
    b.reservationFeeStatus !== "OPTIONAL_UNPAID" &&
    b.reservationFeeStatus !== "PENDING" &&
    b.reservationFeeStatus !== "FAILED"
  );
}

export function canShowQrPass(b: CustomerBookingItem): boolean {
  return (
    Boolean(b.qrPayload) &&
    (b.status === "APPROVED" ||
      b.status === "ATTENDANCE_CONFIRMED" ||
      b.status === "CHECKED_IN")
  );
}
