import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import {
  FEE_STATUS_LABEL,
  canShowQrPass,
  filterBookingsByTab,
  formatBookingTime,
  formatCancelTierSummary,
  formatRemainingDuration,
  getBookingTab,
  getCountdownTarget,
  getStatusMeta,
  isBookingDisputeEligible,
  isBookingReviewEligible,
  shouldShowReportIssueButton,
  type CustomerBookingItem,
} from "@/components/marketplace/bookings/bookingStatusMeta";

function makeBooking(overrides: Partial<CustomerBookingItem> = {}): CustomerBookingItem {
  return {
    id: "00000000-0000-0000-0000-000000000001",
    bookingCode: "BYP-TEST-01",
    venueId: "00000000-0000-0000-0000-000000000010",
    venueName: "Test Turf",
    venueSlug: "test-turf",
    venueTimezone: "Asia/Kolkata",
    venueLocality: "College Road",
    venueCity: "Nashik",
    packageId: "00000000-0000-0000-0000-000000000020",
    packageName: "Ground 1",
    lateArrivalGraceMinutes: 15,
    businessDate: "2027-01-15",
    startAt: "2027-01-15T10:00:00.000Z",
    endAt: "2027-01-15T11:00:00.000Z",
    durationMinutes: 60,
    status: "APPROVED",
    checkoutExpiresAt: null,
    approvalDeadlineAt: null,
    skipAttendanceReminders: false,
    totalPaise: 100000,
    reservationFeePaise: 20000,
    reservationFeeStatus: "PAID",
    remainingDuePaise: 80000,
    actualCollectedPaise: null,
    collectionStatus: "NOT_DUE",
    disputeStatus: "NONE",
    hasReceipt: false,
    receiptAckStatus: null,
    hasReview: false,
    openDisputeId: null,
    qrPayload: "BYT1:BYP-TEST-01:abcdefghijkl",
    ...overrides,
  };
}

describe("Phase 3 — Customer /bookings UI helpers & dialog hygiene", () => {
  it("classifies statuses into upcoming, completed, and past tabs with readable labels", () => {
    expect(getBookingTab("PENDING_PAYMENT")).toBe("upcoming");
    expect(getBookingTab("PENDING_APPROVAL")).toBe("upcoming");
    expect(getBookingTab("APPROVED")).toBe("upcoming");
    expect(getBookingTab("ATTENDANCE_CONFIRMED")).toBe("upcoming");
    expect(getBookingTab("CHECKED_IN")).toBe("upcoming");
    expect(getBookingTab("COMPLETED")).toBe("completed");
    expect(getBookingTab("CANCELLED_BY_CUSTOMER")).toBe("past");
    expect(getBookingTab("AUTO_CANCELLED_NO_CONFIRM")).toBe("past");
    expect(getBookingTab("REJECTED")).toBe("past");
    expect(getBookingTab("PAYMENT_FAILED")).toBe("past");

    const rows = [
      makeBooking({ id: "1", status: "PENDING_APPROVAL" }),
      makeBooking({ id: "2", status: "COMPLETED" }),
      makeBooking({ id: "3", status: "REJECTED" }),
    ];
    expect(filterBookingsByTab(rows, "upcoming").map((b) => b.id)).toEqual(["1"]);
    expect(filterBookingsByTab(rows, "completed").map((b) => b.id)).toEqual(["2"]);
    expect(filterBookingsByTab(rows, "past").map((b) => b.id)).toEqual(["3"]);

    expect(getStatusMeta("PENDING_APPROVAL").label).toBe("Awaiting Approval");
    expect(getStatusMeta("AUTO_CANCELLED_NO_CONFIRM").label).toBe("Auto-Cancelled");
  });

  it("formats times in the venue's timezone (BR-09), not hardcoded IST", () => {
    const iso = "2027-01-15T10:00:00.000Z";
    expect(formatBookingTime(iso, "Asia/Kolkata")).toBe("3:30pm");
    expect(formatBookingTime(iso, "America/New_York")).toBe("5:00am");
  });

  it("computes countdown targets and respects short-lead BR-08 skip flag", () => {
    const now = new Date("2027-01-15T09:30:00.000Z").getTime();

    const payCd = getCountdownTarget(
      makeBooking({
        status: "PENDING_PAYMENT",
        checkoutExpiresAt: "2027-01-15T09:32:00.000Z",
      }),
      now
    );
    expect(payCd?.label).toContain("Payment hold");
    expect(payCd?.urgent).toBe(true);
    expect(formatRemainingDuration(payCd!.targetMs - now)).toBe("02:00");

    const approvalCd = getCountdownTarget(
      makeBooking({
        status: "PENDING_APPROVAL",
        approvalDeadlineAt: "2027-01-15T09:42:00.000Z",
      }),
      now
    );
    expect(approvalCd?.label).toContain("Approval window");
    expect(approvalCd?.urgent).toBe(false);

    const attendCd = getCountdownTarget(
      makeBooking({ status: "APPROVED", skipAttendanceReminders: false }),
      now
    );
    expect(attendCd?.label).toContain("Confirm attendance");

    // Short-lead (<60m) skips reminders & auto-cancel per Decision #4
    const skippedCd = getCountdownTarget(
      makeBooking({ status: "APPROVED", skipAttendanceReminders: true }),
      now
    );
    expect(skippedCd).toBeNull();
  });

  it("enforces QR pass, review, and dispute eligibility helpers", () => {
    expect(canShowQrPass(makeBooking({ status: "APPROVED" }))).toBe(true);
    expect(canShowQrPass(makeBooking({ status: "PENDING_APPROVAL" }))).toBe(false);
    expect(canShowQrPass(makeBooking({ status: "COMPLETED" }))).toBe(false);
    expect(canShowQrPass(makeBooking({ status: "APPROVED", qrPayload: null }))).toBe(false);

    expect(
      isBookingReviewEligible(
        makeBooking({ status: "COMPLETED", collectionStatus: "COLLECTED", hasReview: false })
      )
    ).toBe(true);
    expect(
      isBookingReviewEligible(
        makeBooking({ status: "COMPLETED", collectionStatus: "COLLECTED", hasReview: true })
      )
    ).toBe(false);
    expect(
      isBookingReviewEligible(
        makeBooking({ status: "APPROVED", collectionStatus: "NOT_DUE" })
      )
    ).toBe(false);

    expect(isBookingDisputeEligible(makeBooking({ status: "PENDING_PAYMENT" }))).toBe(false);
    expect(isBookingDisputeEligible(makeBooking({ status: "PAYMENT_FAILED" }))).toBe(false);
    expect(isBookingDisputeEligible(makeBooking({ status: "COMPLETED" }))).toBe(true);
    expect(isBookingDisputeEligible(makeBooking({ status: "REJECTED" }))).toBe(true);
  });

  it("maps all canonical ReservationFeeStatus enums (incl. REFUNDED, PARTIAL_REFUND, OPTIONAL_UNPAID) and formats cancel tiers (L-2)", () => {
    expect(FEE_STATUS_LABEL.NOT_REQUIRED).toBe("Pay at ground");
    expect(FEE_STATUS_LABEL.OPTIONAL_UNPAID).toBe("Pay at ground");
    expect(FEE_STATUS_LABEL.PENDING).toBe("Fee unpaid");
    expect(FEE_STATUS_LABEL.PAID).toBe("Fee paid");
    expect(FEE_STATUS_LABEL.REFUND_PENDING).toBe("Refund pending");
    expect(FEE_STATUS_LABEL.PARTIAL_REFUND).toBe("Partial refund");
    expect(FEE_STATUS_LABEL.REFUNDED).toBe("Refunded (100%)");
    expect(FEE_STATUS_LABEL.FORFEITED).toBe("Fee forfeited");
    expect(FEE_STATUS_LABEL.FAILED).toBe("Fee failed");
    expect(
      formatCancelTierSummary([
        { minHoursBefore: 24, refundPercent: 100 },
        { minHoursBefore: 4, refundPercent: 50 },
        { minHoursBefore: 0, refundPercent: 0 },
      ])
    ).toBe("24h+: 100% · 4h+: 50% · Under 4h: 0%");
    expect(
      formatCancelTierSummary([
        { minHoursBefore: 12, refundPercent: 100 },
        { minHoursBefore: 0, refundPercent: 25 },
      ])
    ).toBe("12h+: 100% · Under 12h: 25%");
  });

  it("exposes Report Issue button for eligible refunded/declined/expired bookings (H-1)", () => {
    expect(
      shouldShowReportIssueButton(
        makeBooking({ status: "REJECTED", reservationFeeStatus: "REFUND_PENDING" })
      )
    ).toBe(true);
    expect(
      shouldShowReportIssueButton(
        makeBooking({ status: "APPROVAL_EXPIRED", reservationFeeStatus: "REFUNDED_FULL" })
      )
    ).toBe(true);
    expect(
      shouldShowReportIssueButton(
        makeBooking({ status: "CANCELLED_BY_VENUE", reservationFeeStatus: "PAID" })
      )
    ).toBe(true);
    expect(
      shouldShowReportIssueButton(
        makeBooking({ status: "NO_SHOW", reservationFeeStatus: "FORFEITED" })
      )
    ).toBe(true);
    expect(
      shouldShowReportIssueButton(
        makeBooking({ status: "CANCELLED_BY_CUSTOMER", reservationFeeStatus: "OPTIONAL_UNPAID" })
      )
    ).toBe(false);
    expect(
      shouldShowReportIssueButton(
        makeBooking({ status: "PENDING_PAYMENT", reservationFeeStatus: "PENDING" })
      )
    ).toBe(false);
    expect(
      shouldShowReportIssueButton(
        makeBooking({ status: "PAYMENT_FAILED", reservationFeeStatus: "FAILED" })
      )
    ).toBe(false);
  });

  it("keeps Modal focus effect decoupled from inline onClose identity changes (C-2)", () => {
    const modalSource = fs.readFileSync(
      path.join(process.cwd(), "src/components/ui/Modal.tsx"),
      "utf8"
    );
    expect(modalSource).toContain("onCloseRef.current = onClose");
    expect(modalSource).toContain("onCloseRef.current()");
    expect(modalSource).not.toMatch(/\[\s*open\s*,\s*onClose\s*\]/);
  });

  it("contains zero native alert/confirm/prompt dialogs in customer-facing Phase 3 files", () => {
    const customerFiles = [
      "src/app/bookings/page.tsx",
      "src/app/account/page.tsx",
      "src/app/checkout/page.tsx",
      "src/components/ui/Modal.tsx",
      "src/components/marketplace/DiscoveryClient.tsx",
      "src/components/marketplace/VenueDetailClient.tsx",
      "src/components/marketplace/CheckoutClient.tsx",
      "src/components/marketplace/BytHeader.tsx",
      "src/components/marketplace/bookings/QrPassModal.tsx",
      "src/components/marketplace/bookings/ReceiptAndDisputeModals.tsx",
    ];
    const nativeDialogRe = /(?<![a-zA-Z0-9_$.])(alert|confirm|prompt)\(|window\.(alert|confirm|prompt)\(/;
    for (const rel of customerFiles) {
      const content = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
      expect(nativeDialogRe.test(content), `Found native dialog in ${rel}`).toBe(false);
    }
  });
});
