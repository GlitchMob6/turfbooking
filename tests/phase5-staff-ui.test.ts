import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));

import {
  computeExpectedRemainingPaise,
  computeStaffOperationalCounts,
  formatPaiseInr,
  formatSlotTimeRange,
  formatStaffErrorMessage,
  getCheckInWindowSummary,
  getStaffApprovalCountdown,
  getStaffBookingStatusMeta,
  getStaffFeeStatusLabel,
  getTodayDateInTimezone,
  isStaffApprovalExpired,
  isStaffBookingActionAllowed,
  MAX_COLLECTED_AMOUNT_PAISE,
  parseRupeesToPaise,
  parseStaffLookupInput,
  resolveStaffVenuePermissions,
  safeParseJson,
  shouldApplyStaffResponse,
  STAFF_STATUS_FILTER_OPTIONS,
  validateCollectedAmountPaise,
} from "@/components/portal/staff/staffUtils";
import { StaffPortalShell } from "@/components/portal/staff/StaffPortalShell";
import {
  ApproveBookingModal,
  CompleteCollectModal,
  NoShowBookingModal,
  RejectBookingModal,
} from "@/components/portal/staff/BookingActionModals";
import { QrCheckInModal, stopScannerInstanceOnce, type StoppableScanner } from "@/components/portal/staff/QrCheckInModal";
import type { StaffBookingRow, StaffLookupResult } from "@/components/portal/staff/types";

describe("Phase 5 Batch 2 — Staff UI Foundation Utilities", () => {
  it("fails closed for resolveStaffVenuePermissions across missing, malformed, wrong-role & wrong-venue inputs", () => {
    const venueA = "venue-a";
    const venueB = "venue-b";

    // Wrong roles fail closed
    for (const badRole of ["OWNER", "MANAGER", "SUPER_ADMIN", "CUSTOMER", ""]) {
      const perms = resolveStaffVenuePermissions({
        role: badRole,
        venueId: venueA,
        assignedVenues: [
          {
            venueId: venueA,
            venueName: "A",
            venueTimezone: "Asia/Kolkata",
            permissions: ["bookings.view", "bookings.approve", "checkin.qr"],
          },
        ],
      });
      expect(Object.values(perms).every((v) => v === false)).toBe(true);
    }

    // Null / undefined / empty venueId / malformed permissions fail closed
    expect(
      resolveStaffVenuePermissions({
        role: "STAFF",
        venueId: venueA,
        assignedVenues: null,
      }).canViewBookings
    ).toBe(false);

    expect(
      resolveStaffVenuePermissions({
        role: "STAFF",
        venueId: "",
        assignedVenues: [
          {
            venueId: venueA,
            venueName: "A",
            venueTimezone: "Asia/Kolkata",
            permissions: ["bookings.view", "checkin.qr"],
          },
        ],
      }).canCheckIn
    ).toBe(false);

    expect(
      resolveStaffVenuePermissions({
        role: "STAFF",
        venueId: venueA,
        assignedVenues: [
          {
            venueId: venueA,
            venueName: "A",
            venueTimezone: "Asia/Kolkata",
            permissions: "bookings.approve",
          },
        ],
      }).canApprove
    ).toBe(false);

    // Wrong venue does NOT leak permissions
    const wrongVenue = resolveStaffVenuePermissions({
      role: "STAFF",
      venueId: venueB,
      assignedVenues: [
        {
          venueId: venueA,
          venueName: "A",
          venueTimezone: "Asia/Kolkata",
          permissions: ["bookings.view", "bookings.approve", "checkin.qr", "collections.record", "noshow.mark"],
        },
      ],
    });
    expect(Object.values(wrongVenue).every((v) => v === false)).toBe(true);

    // bookings.view alone NEVER implies bookings.approve or operational actions
    const viewOnly = resolveStaffVenuePermissions({
      role: "STAFF",
      venueId: venueA,
      assignedVenues: [
        {
          venueId: venueA,
          venueName: "A",
          venueTimezone: "Asia/Kolkata",
          permissions: ["bookings.view"],
        },
      ],
    });
    expect(viewOnly).toEqual({
      canViewBookings: true,
      canApprove: false,
      canManageBookings: false,
      canCheckIn: false,
      canCollect: false,
      canMarkNoShow: false,
      canCreateOffline: false,
    });

    // Conflicting duplicate active rows for the same venueId INTERSECT (fail closed!)
    const intersected = resolveStaffVenuePermissions({
      role: "STAFF",
      venueId: venueA,
      assignedVenues: [
        {
          venueId: venueA,
          venueName: "A",
          venueTimezone: "Asia/Kolkata",
          permissions: ["bookings.view", "checkin.qr", "collections.record", 123],
        },
        {
          venueId: venueA,
          venueName: "A",
          venueTimezone: "Asia/Kolkata",
          permissions: ["bookings.view", "collections.record", null, "noshow.mark"],
        },
      ],
    });
    expect(intersected.canViewBookings).toBe(true);
    expect(intersected.canCollect).toBe(true);
    expect(intersected.canCheckIn).toBe(false);
    expect(intersected.canMarkNoShow).toBe(false);
    expect(intersected.canApprove).toBe(false);

    // If any duplicate matching row has malformed permissions, fail closed completely
    const malformedDup = resolveStaffVenuePermissions({
      role: "STAFF",
      venueId: venueA,
      assignedVenues: [
        {
          venueId: venueA,
          venueName: "A",
          venueTimezone: "Asia/Kolkata",
          permissions: ["bookings.view", "checkin.qr"],
        },
        {
          venueId: venueA,
          venueName: "A",
          venueTimezone: "Asia/Kolkata",
          permissions: "invalid",
        },
      ],
    });
    expect(Object.values(malformedDup).every((v) => v === false)).toBe(true);
  });

  it("formats and parses INR paise strictly without floating-point drift", () => {
    expect(formatPaiseInr(120000)).toBe("₹1,200");
    expect(formatPaiseInr(125050)).toBe("₹1,250.50");
    expect(formatPaiseInr(0)).toBe("₹0");
    expect(formatPaiseInr(Number.NaN)).toBe("₹0");

    expect(parseRupeesToPaise("19.99")).toBe(1999);
    expect(parseRupeesToPaise("1200")).toBe(120000);
    expect(parseRupeesToPaise("0")).toBe(0);
    expect(parseRupeesToPaise("50.5")).toBe(5050);

    for (const invalid of ["", "   ", "-10", "10.123", "1e4", "abc", "₹100", "10."]) {
      expect(parseRupeesToPaise(invalid)).toBeNull();
    }

    // Expected remaining deducts ONLY PAID reservation fees
    expect(
      computeExpectedRemainingPaise({
        totalPaise: 120000,
        reservationFeePaise: 20000,
        reservationFeeStatus: "PAID",
      })
    ).toBe(100000);
    expect(
      computeExpectedRemainingPaise({
        totalPaise: 120000,
        reservationFeePaise: 20000,
        reservationFeeStatus: "PENDING",
      })
    ).toBe(120000);
    expect(
      computeExpectedRemainingPaise({
        totalPaise: 10000,
        reservationFeePaise: 20000,
        reservationFeeStatus: "PAID",
      })
    ).toBe(0);
  });

  it("formats canonical slot labels, statuses, fee labels, timezone dates & operational counts", () => {
    // 00:30Z -> 06:00am IST, 01:30Z -> 07:00am IST
    expect(
      formatSlotTimeRange(
        "2027-08-10T00:30:00.000Z",
        "2027-08-10T01:30:00.000Z",
        "Asia/Kolkata"
      )
    ).toBe("6:00am to 7:00am");

    expect(STAFF_STATUS_FILTER_OPTIONS).toHaveLength(14);
    expect(getStaffBookingStatusMeta("PENDING_APPROVAL").label).toBe("Awaiting Approval");
    expect(getStaffBookingStatusMeta("APPROVAL_EXPIRED").label).toBe("Approval Expired");
    expect(getStaffFeeStatusLabel("REFUNDED")).toBe("Refunded (100%)");
    expect(getStaffFeeStatusLabel("PARTIAL_REFUND")).toBe("Partial refund");

    expect(getTodayDateInTimezone("Asia/Kolkata", new Date("2027-08-10T20:00:00.000Z"))).toBe(
      "2027-08-11"
    );
    expect(getTodayDateInTimezone("Invalid/Zone", new Date("2027-08-10T20:00:00.000Z"))).toBe(
      "2027-08-11"
    );

    const counts = computeStaffOperationalCounts([
      { status: "PENDING_APPROVAL" },
      { status: "APPROVED" },
      { status: "ATTENDANCE_CONFIRMED" },
      { status: "CHECKED_IN" },
      { status: "COMPLETED" },
      { status: "NO_SHOW" },
      { status: "CANCELLED_BY_VENUE" },
    ]);
    expect(counts).toEqual({
      total: 7,
      pendingApproval: 1,
      awaitingCheckIn: 2,
      checkedIn: 1,
      completed: 1,
      noShowOrCancelled: 2,
    });
  });

  it("parses untrusted QR/code inputs strictly and summarizes check-in windows accurately", () => {
    const validQr = "BYT1:BYP-270810-AB12:AbCdEf123_-9";
    expect(parseStaffLookupInput(validQr)).toEqual({
      kind: "qr",
      qrPayload: validQr,
      bookingCode: "BYP-270810-AB12",
    });

    expect(parseStaffLookupInput("  byp-270810-ab12 ")).toEqual({
      kind: "code",
      bookingCode: "BYP-270810-AB12",
    });

    for (const bad of [
      "",
      "https://evil.example/BYT1:CODE:123456789012",
      "<script>alert(1)</script>",
      "BYT1:SHORT:BAD",
      "BYT1:BYP-1234:short",
      "ab",
      "has spaces",
    ]) {
      expect(parseStaffLookupInput(bad).kind).toBe("invalid");
    }

    const baseLookup: StaffLookupResult = {
      booking: {
        id: "b1",
        bookingCode: "BYP-1234",
        venueId: "v1",
        packageId: "p1",
        packageName: "Pitch 1",
        customerName: "Player",
        customerPhone: "+919999999999",
        venueTimezone: "Asia/Kolkata",
        businessDate: "2027-08-10",
        startAt: "2027-08-10T10:00:00.000Z",
        endAt: "2027-08-10T11:00:00.000Z",
        durationMinutes: 60,
        status: "APPROVED",
        totalPaise: 120000,
        reservationFeePaise: 0,
        reservationFeeStatus: "NOT_REQUIRED",
        remainingDuePaise: 120000,
        actualCollectedPaise: null,
        collectionStatus: "DUE",
        collectionMethod: null,
        varianceReason: null,
        approvalDeadlineAt: null,
        checkedInAt: null,
      },
      packageName: "Pitch 1",
      venueTimezone: "Asia/Kolkata",
      checkInWindow: {
        earliestAt: "2027-08-10T09:30:00.000Z",
        latestAt: "2027-08-10T11:15:00.000Z",
        earlyWindowMinutes: 30,
        lateArrivalGraceMinutes: 15,
        tooEarly: false,
        expired: false,
        alreadyCheckedIn: false,
        withinWindow: true,
        canCheckInNow: true,
      },
      actions: { canCheckIn: true, canComplete: false, canMarkNoShow: true },
    };

    expect(getCheckInWindowSummary(baseLookup).state).toBe("READY");
    expect(getCheckInWindowSummary(baseLookup).canCheckInNow).toBe(true);

    expect(
      getCheckInWindowSummary({
        ...baseLookup,
        checkInWindow: {
          ...baseLookup.checkInWindow,
          tooEarly: true,
          withinWindow: false,
          canCheckInNow: false,
        },
      }).state
    ).toBe("TOO_EARLY");

    expect(
      getCheckInWindowSummary({
        ...baseLookup,
        checkInWindow: {
          ...baseLookup.checkInWindow,
          expired: true,
          withinWindow: false,
          canCheckInNow: false,
        },
      }).state
    ).toBe("EXPIRED");

    expect(
      getCheckInWindowSummary({
        ...baseLookup,
        checkInWindow: {
          ...baseLookup.checkInWindow,
          alreadyCheckedIn: true,
          canCheckInNow: false,
        },
      }).state
    ).toBe("ALREADY_CHECKED_IN");

    expect(
      getCheckInWindowSummary({
        ...baseLookup,
        booking: { ...baseLookup.booking, status: "PENDING_APPROVAL" },
        checkInWindow: { ...baseLookup.checkInWindow, canCheckInNow: false },
      }).state
    ).toBe("NOT_ELIGIBLE");
  });

  it("gates action buttons by status, approval expiry, and exact permissions & blocks stale venue/date responses", () => {
    const nowMs = Date.parse("2027-08-10T10:00:00.000Z");
    const fullStaff = resolveStaffVenuePermissions({
      role: "STAFF",
      venueId: "v1",
      assignedVenues: [
        {
          venueId: "v1",
          venueName: "V1",
          venueTimezone: "Asia/Kolkata",
          permissions: [
            "bookings.view",
            "bookings.approve",
            "checkin.qr",
            "collections.record",
            "noshow.mark",
          ],
        },
      ],
    });
    const viewOnly = resolveStaffVenuePermissions({
      role: "STAFF",
      venueId: "v1",
      assignedVenues: [
        {
          venueId: "v1",
          venueName: "V1",
          venueTimezone: "Asia/Kolkata",
          permissions: ["bookings.view"],
        },
      ],
    });

    const activePending = {
      status: "PENDING_APPROVAL" as const,
      approvalDeadlineAt: "2027-08-10T10:04:00.000Z",
      checkedInAt: null,
    };
    const expiredPending = {
      status: "PENDING_APPROVAL" as const,
      approvalDeadlineAt: "2027-08-10T09:59:59.000Z",
      checkedInAt: null,
    };

    expect(getStaffApprovalCountdown(activePending, nowMs)?.urgent).toBe(true);
    expect(getStaffApprovalCountdown(expiredPending, nowMs)?.expired).toBe(true);

    expect(
      isStaffBookingActionAllowed({
        booking: activePending,
        action: "approve",
        permissions: fullStaff,
        nowMs,
      })
    ).toBe(true);
    expect(
      isStaffBookingActionAllowed({
        booking: expiredPending,
        action: "approve",
        permissions: fullStaff,
        nowMs,
      })
    ).toBe(false);
    // Reject remains allowed on expired pending so staff can clear/refund manually
    expect(
      isStaffBookingActionAllowed({
        booking: expiredPending,
        action: "reject",
        permissions: fullStaff,
        nowMs,
      })
    ).toBe(true);
    expect(
      isStaffBookingActionAllowed({
        booking: activePending,
        action: "approve",
        permissions: viewOnly,
        nowMs,
      })
    ).toBe(false);

    const approved = { status: "APPROVED" as const, approvalDeadlineAt: null, checkedInAt: null };
    const checkedIn = {
      status: "CHECKED_IN" as const,
      approvalDeadlineAt: null,
      checkedInAt: "2027-08-10T09:55:00.000Z",
    };

    expect(
      isStaffBookingActionAllowed({ booking: approved, action: "check-in", permissions: fullStaff })
    ).toBe(true);
    expect(
      isStaffBookingActionAllowed({ booking: approved, action: "no-show", permissions: fullStaff })
    ).toBe(true);
    expect(
      isStaffBookingActionAllowed({ booking: approved, action: "check-in", permissions: viewOnly })
    ).toBe(false);
    expect(
      isStaffBookingActionAllowed({ booking: checkedIn, action: "complete", permissions: fullStaff })
    ).toBe(true);
    expect(
      isStaffBookingActionAllowed({ booking: checkedIn, action: "complete", permissions: viewOnly })
    ).toBe(false);

    // Stale response guard requires matching requestId, venueId, and date
    expect(
      shouldApplyStaffResponse({
        requestId: 3,
        latestRequestId: 3,
        requestedVenueId: "v1",
        activeVenueId: "v1",
        requestedDate: "2027-08-10",
        activeDate: "2027-08-10",
      })
    ).toBe(true);
    expect(
      shouldApplyStaffResponse({
        requestId: 2,
        latestRequestId: 3,
        requestedVenueId: "v1",
        activeVenueId: "v1",
        requestedDate: "2027-08-10",
        activeDate: "2027-08-10",
      })
    ).toBe(false);
    expect(
      shouldApplyStaffResponse({
        requestId: 3,
        latestRequestId: 3,
        requestedVenueId: "v1",
        activeVenueId: "v2",
        requestedDate: "2027-08-10",
        activeDate: "2027-08-10",
      })
    ).toBe(false);
    expect(
      shouldApplyStaffResponse({
        requestId: 3,
        latestRequestId: 3,
        requestedVenueId: "v1",
        activeVenueId: "v1",
        requestedDate: "2027-08-10",
        activeDate: "2027-08-11",
      })
    ).toBe(false);
  });

  it("validates collection max cap, error masking, safeParseJson, malformed deadlines, overnight slots & QR edge cases", async () => {
    // Backend collection max (100,000,000 paise = ₹10,00,000)
    expect(MAX_COLLECTED_AMOUNT_PAISE).toBe(100_000_000);
    expect(validateCollectedAmountPaise("1000000")).toEqual({
      ok: true,
      paise: 100_000_000,
    });
    expect(validateCollectedAmountPaise("0")).toEqual({ ok: true, paise: 0 });
    expect(validateCollectedAmountPaise("1000000.01").ok).toBe(false);
    expect(validateCollectedAmountPaise("-5").ok).toBe(false);
    expect(validateCollectedAmountPaise("10.123").ok).toBe(false);

    // formatStaffErrorMessage masks AbortError, network TypeError, SQL/stack traces
    const abortErr = new DOMException("Aborted", "AbortError");
    expect(formatStaffErrorMessage(abortErr, "fallback")).toBe("");
    expect(formatStaffErrorMessage(new TypeError("Failed to fetch"), "fallback")).toMatch(
      /Network error/i
    );
    expect(
      formatStaffErrorMessage(new Error("SELECT * FROM users WHERE id = 1"), "Safe error")
    ).toBe("Safe error");
    expect(formatStaffErrorMessage(new Error("line1\nline2"), "Safe error")).toBe(
      "Safe error"
    );
    expect(formatStaffErrorMessage(new Error(""), "Safe error")).toBe("Safe error");
    expect(formatStaffErrorMessage(new Error("Custom error"), "Safe error")).toBe(
      "Custom error"
    );

    // safeParseJson handles valid objects, malformed JSON, arrays & primitives
    expect(
      await safeParseJson(new Response('{"ok":true}', { status: 200 }))
    ).toEqual({ ok: true });
    expect(
      await safeParseJson(new Response("not-json{", { status: 500 }))
    ).toEqual({});
    expect(
      await safeParseJson(new Response("[1,2,3]", { status: 200 }))
    ).toEqual({});
    expect(
      await safeParseJson(new Response("42", { status: 200 }))
    ).toEqual({});

    // Malformed approval deadline returns null / false safely
    expect(
      getStaffApprovalCountdown(
        { status: "PENDING_APPROVAL", approvalDeadlineAt: "not-a-date" },
        Date.now()
      )
    ).toBeNull();
    expect(
      isStaffApprovalExpired(
        { status: "PENDING_APPROVAL", approvalDeadlineAt: "not-a-date" },
        Date.now()
      )
    ).toBe(false);

    // APPROVED booking with checkedInAt already populated blocks check-in and no-show
    const fullPerms = resolveStaffVenuePermissions({
      role: "STAFF",
      venueId: "v1",
      assignedVenues: [
        {
          venueId: "v1",
          venueName: "V1",
          venueTimezone: "Asia/Kolkata",
          permissions: ["bookings.view", "checkin.qr", "noshow.mark", "collections.record"],
        },
      ],
    });
    const inconsistent = {
      status: "APPROVED" as const,
      approvalDeadlineAt: null,
      checkedInAt: "2027-08-10T09:50:00.000Z",
    };
    expect(
      isStaffBookingActionAllowed({
        booking: inconsistent,
        action: "check-in",
        permissions: fullPerms,
      })
    ).toBe(false);
    expect(
      isStaffBookingActionAllowed({
        booking: inconsistent,
        action: "no-show",
        permissions: fullPerms,
      })
    ).toBe(false);

    // Overnight slot formatting in Asia/Kolkata
    // 18:00Z -> 11:30pm IST, 19:00Z -> 12:30am IST
    expect(
      formatSlotTimeRange(
        "2027-08-10T18:00:00.000Z",
        "2027-08-10T19:00:00.000Z",
        "Asia/Kolkata"
      )
    ).toBe("11:30pm to 12:30am");
    // 18:30Z -> 12:00am IST, 19:30Z -> 1:00am IST
    expect(
      formatSlotTimeRange(
        "2027-08-10T18:30:00.000Z",
        "2027-08-10T19:30:00.000Z",
        "Asia/Kolkata"
      )
    ).toBe("12:00am to 1:00am");

    // Case-sensitive BYT1 prefix & booking-code boundary lengths (4..32)
    expect(parseStaffLookupInput("byt1:BYP-1234:AbCdEf123_-9").kind).toBe("invalid");
    expect(parseStaffLookupInput("ABC").kind).toBe("invalid");
    expect(parseStaffLookupInput("ABCD")).toEqual({ kind: "code", bookingCode: "ABCD" });
    const len32 = "A".repeat(32);
    expect(parseStaffLookupInput(len32)).toEqual({ kind: "code", bookingCode: len32 });
    expect(parseStaffLookupInput("A".repeat(33)).kind).toBe("invalid");
  });

  it("renders StaffPortalShell & accessible modals cleanly without owner finance/settings controls", () => {
    const html = renderToStaticMarkup(
      React.createElement(StaffPortalShell, { actorName: "Ground Staff Test", role: "STAFF" })
    );
    expect(html).toContain("Ground Staff Operations");
    expect(html).toContain("Ground Staff Test");
    expect(html).not.toContain("Commission Balance");
    expect(html).not.toContain("Revenue Breakdown");
    expect(html).not.toContain("Export Page CSV");
    expect(html).not.toContain("Pricing Rules");
    expect(html).not.toContain("Venue Settings");

    const sampleBooking: StaffBookingRow = {
      id: "b-modal-1",
      bookingCode: "GP-270810-AB23",
      venueId: "v1",
      packageId: "p1",
      packageName: "Pitch 1",
      customerName: "Modal Player",
      customerPhone: "+919876543210",
      venueTimezone: "Asia/Kolkata",
      businessDate: "2027-08-10",
      startAt: "2027-08-10T10:00:00.000Z",
      endAt: "2027-08-10T11:00:00.000Z",
      durationMinutes: 60,
      status: "CHECKED_IN",
      totalPaise: 120000,
      reservationFeePaise: 20000,
      reservationFeeStatus: "PAID",
      remainingDuePaise: 100000,
      actualCollectedPaise: null,
      collectionStatus: "DUE",
      collectionMethod: null,
      varianceReason: null,
      approvalDeadlineAt: null,
      checkedInAt: "2027-08-10T09:55:00.000Z",
    };

    const collectHtml = renderToStaticMarkup(
      React.createElement(CompleteCollectModal, {
        booking: sampleBooking,
        venueTimezone: "Asia/Kolkata",
        onClose: () => {},
        onSuccess: () => {},
      })
    );
    expect(collectHtml).toContain("Complete &amp; Collect");
    expect(collectHtml).toContain("aria-pressed=\"false\"");
    expect(collectHtml).toContain("₹1,000");

    const rejectHtml = renderToStaticMarkup(
      React.createElement(RejectBookingModal, {
        booking: { ...sampleBooking, status: "PENDING_APPROVAL", checkedInAt: null },
        venueTimezone: "Asia/Kolkata",
        onClose: () => {},
        onSuccess: () => {},
      })
    );
    expect(rejectHtml).toContain("Decline");
    expect(rejectHtml).toContain("100% refund");

    const approveHtml = renderToStaticMarkup(
      React.createElement(ApproveBookingModal, {
        booking: { ...sampleBooking, status: "PENDING_APPROVAL", checkedInAt: null },
        venueTimezone: "Asia/Kolkata",
        onClose: () => {},
        onSuccess: () => {},
      })
    );
    expect(approveHtml).toContain("Approve Booking");

    const noShowHtml = renderToStaticMarkup(
      React.createElement(NoShowBookingModal, {
        booking: { ...sampleBooking, status: "APPROVED", checkedInAt: null },
        venueTimezone: "Asia/Kolkata",
        onClose: () => {},
        onSuccess: () => {},
      })
    );
    expect(noShowHtml).toContain("Mark No-Show");
    expect(noShowHtml).toContain("forfeited");

    const qrNoPermHtml = renderToStaticMarkup(
      React.createElement(QrCheckInModal, {
        open: true,
        canCheckIn: false,
        onClose: () => {},
        onCheckedIn: () => {},
      })
    );
    expect(qrNoPermHtml).toContain("checkin.qr");
    expect(qrNoPermHtml).not.toContain("Start Camera Scan");

    const qrPermHtml = renderToStaticMarkup(
      React.createElement(QrCheckInModal, {
        open: true,
        canCheckIn: true,
        onClose: () => {},
        onCheckedIn: () => {},
      })
    );
    expect(qrPermHtml).toContain("Start Camera Scan");
    expect(qrPermHtml).toContain("Manual booking code lookup");
  });

  it("stops and clears QR scanner instances idempotently without double-stop or unhandled rejection", async () => {
    const stoppedSet = new WeakSet<StoppableScanner>();

    // null is a safe no-op
    expect(await stopScannerInstanceOnce(null, stoppedSet)).toBe(false);

    // Concurrent calls stop & clear strictly once even if stop() rejects
    let stopCalls = 0;
    let clearCalls = 0;
    const scanningInstance: StoppableScanner = {
      getState: () => 2, // SCANNING
      stop: async () => {
        stopCalls += 1;
        throw new Error("Stream already terminated");
      },
      clear: () => {
        clearCalls += 1;
      },
    };
    const [first, second] = await Promise.all([
      stopScannerInstanceOnce(scanningInstance, stoppedSet),
      stopScannerInstanceOnce(scanningInstance, stoppedSet),
    ]);
    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(stopCalls).toBe(1);
    expect(clearCalls).toBe(1);

    // NOT_STARTED (1) skips stop() but still runs clear() once
    let idleStopCalls = 0;
    let idleClearCalls = 0;
    const idleInstance: StoppableScanner = {
      getState: () => 1,
      stop: async () => {
        idleStopCalls += 1;
      },
      clear: () => {
        idleClearCalls += 1;
      },
    };
    expect(await stopScannerInstanceOnce(idleInstance, stoppedSet)).toBe(true);
    expect(await stopScannerInstanceOnce(idleInstance, stoppedSet)).toBe(false);
    expect(idleStopCalls).toBe(0);
    expect(idleClearCalls).toBe(1);
  });
});
