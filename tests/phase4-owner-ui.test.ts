import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
import {
  buildCsvDocument,
  formatActionErrorMessage,
  formatMinuteLabel12h,
  formatPaiseInr,
  formatSlotTimeRange,
  getApprovalCountdown,
  minuteToHHMM,
  parseRupeesToPaise,
  resolveOwnerPortalPermissions,
  safeParseJson,
  sanitizeCsvCell,
  shouldApplyScopedResponse,
} from "@/components/portal/owner/ownerUtils";

describe("Phase 4 Batch 3 — Owner Portal UI Utilities", () => {
  it("formats integer paise money values cleanly without float drift", () => {
    expect(formatPaiseInr(0)).toBe("₹0");
    expect(formatPaiseInr(120000)).toBe("₹1,200");
    expect(formatPaiseInr(123450)).toBe("₹1,234.50");
    expect(parseRupeesToPaise("1200")).toBe(120000);
    expect(parseRupeesToPaise("199.99")).toBe(19999);
    expect(parseRupeesToPaise("-5")).toBeNull();
    expect(parseRupeesToPaise("")).toBeNull();
    expect(parseRupeesToPaise("abc")).toBeNull();
  });

  it("formats slot ranges and operating minutes with overnight indicator", () => {
    expect(minuteToHHMM(300)).toBe("05:00");
    expect(minuteToHHMM(1500)).toBe("01:00");
    expect(formatMinuteLabel12h(300)).toBe("5:00am");
    expect(formatMinuteLabel12h(1500)).toBe("1:00am (+1d)");
    const range = formatSlotTimeRange(
      "2027-01-02T00:30:00.000Z",
      "2027-01-02T01:30:00.000Z",
      "Asia/Kolkata"
    );
    expect(range).toBe("6:00am to 7:00am");
  });

  it("computes approval countdowns and blocks expired approvals", () => {
    const now = Date.parse("2027-01-02T10:00:00.000Z");

    const active = getApprovalCountdown(
      {
        status: "PENDING_APPROVAL",
        approvalDeadlineAt: "2027-01-02T10:04:30.000Z",
        isApprovalExpired: false,
      },
      now
    );
    expect(active).toEqual({
      expired: false,
      label: "04:30",
      remainingMs: 270_000,
      urgent: true,
    });

    const normal = getApprovalCountdown(
      {
        status: "PENDING_APPROVAL",
        approvalDeadlineAt: "2027-01-02T10:12:00.000Z",
        isApprovalExpired: false,
      },
      now
    );
    expect(normal?.urgent).toBe(false);
    expect(normal?.expired).toBe(false);

    const expired = getApprovalCountdown(
      {
        status: "PENDING_APPROVAL",
        approvalDeadlineAt: "2027-01-02T09:59:00.000Z",
        isApprovalExpired: true,
      },
      now
    );
    expect(expired).toEqual({
      expired: true,
      label: "Expired",
      remainingMs: 0,
      urgent: true,
    });

    expect(
      getApprovalCountdown(
        {
          status: "APPROVED",
          approvalDeadlineAt: "2027-01-02T10:12:00.000Z",
          isApprovalExpired: false,
        },
        now
      )
    ).toBeNull();
  });

  it("neutralizes spreadsheet formula injection in CSV exports", () => {
    expect(sanitizeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(sanitizeCsvCell("+1234")).toBe("'+1234");
    expect(sanitizeCsvCell("-1234")).toBe("'-1234");
    expect(sanitizeCsvCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
    expect(sanitizeCsvCell("\t=1+1")).toBe("'\t=1+1");
    expect(sanitizeCsvCell('Hello, "BYP"')).toBe('"Hello, ""BYP"""');

    const csv = buildCsvDocument(
      ["Code", "Note"],
      [["BYP-001", "=HYPERLINK(\"https://evil.test\")"]]
    );
    expect(csv).toContain("Code,Note\r\n");
    expect(csv).toContain('"\'=HYPERLINK(""https://evil.test"")"');
  });

  it("resolves Owner and Manager permissions fail-closed", () => {
    const ownerPerms = resolveOwnerPortalPermissions({
      role: "OWNER",
      venueId: "v1",
      assignedVenues: null,
      canViewOwnerFinance: true,
    });
    expect(ownerPerms.canApprove).toBe(true);
    expect(ownerPerms.canManageVenue).toBe(true);
    expect(ownerPerms.canViewFinance).toBe(true);
    expect(ownerPerms.isSuperAdmin).toBe(false);

    // Delegated OWNER (or missing flag) fails closed for owner financial access (UI-M3)
    const delegatedOwnerPerms = resolveOwnerPortalPermissions({
      role: "OWNER",
      venueId: "v1",
      assignedVenues: null,
      canViewOwnerFinance: false,
    });
    expect(delegatedOwnerPerms.canViewFinance).toBe(false);
    const missingFlagOwnerPerms = resolveOwnerPortalPermissions({
      role: "OWNER",
      venueId: "v1",
      assignedVenues: null,
    });
    expect(missingFlagOwnerPerms.canViewFinance).toBe(false);

    const saPerms = resolveOwnerPortalPermissions({
      role: "SUPER_ADMIN",
      venueId: "v1",
      assignedVenues: null,
    });
    expect(saPerms.canViewFinance).toBe(true);
    expect(saPerms.isSuperAdmin).toBe(true);

    const mgrLimited = resolveOwnerPortalPermissions({
      role: "MANAGER",
      venueId: "v1",
      assignedVenues: [
        { venueId: "v1", permissions: ["bookings.view", "schedules.manage"] },
      ],
    });
    expect(mgrLimited.canApprove).toBe(false);
    expect(mgrLimited.canManageVenue).toBe(false);
    expect(mgrLimited.canManageSchedules).toBe(true);
    expect(mgrLimited.canManagePricing).toBe(false);
    expect(mgrLimited.canViewTeam).toBe(false);
    expect(mgrLimited.canViewFinance).toBe(false);

    const mgrApproved = resolveOwnerPortalPermissions({
      role: "MANAGER",
      venueId: "v1",
      assignedVenues: [
        {
          venueId: "v1",
          permissions: ["bookings.approve", "bookings.manage", "pricing.manage"],
        },
      ],
    });
    expect(mgrApproved.canApprove).toBe(true);
    expect(mgrApproved.canManageBookings).toBe(true);
    expect(mgrApproved.canManagePricing).toBe(true);
    expect(mgrApproved.canViewFinance).toBe(false);
  });

  it("rejects stale venue-switch responses and sanitizes network/internal errors (UI-M1, UI-M2, UI-L1)", async () => {
    // Rapid switch from venue-a (req 1) to venue-b (req 2)
    expect(
      shouldApplyScopedResponse({
        requestId: 1,
        latestRequestId: 2,
        requestedVenueId: "venue-a",
        activeVenueId: "venue-b",
      })
    ).toBe(false);
    expect(
      shouldApplyScopedResponse({
        requestId: 2,
        latestRequestId: 2,
        requestedVenueId: "venue-a",
        activeVenueId: "venue-b",
      })
    ).toBe(false);
    expect(
      shouldApplyScopedResponse({
        requestId: 2,
        latestRequestId: 2,
        requestedVenueId: "venue-b",
        activeVenueId: "venue-b",
      })
    ).toBe(true);

    // Friendly network error mapping without leaking internals or stack traces
    expect(
      formatActionErrorMessage(new TypeError("Failed to fetch"), "Fallback")
    ).toBe("Network error. Please check your connection and try again.");
    expect(
      formatActionErrorMessage(
        new Error("SELECT * FROM users\n at line 42"),
        "Could not save."
      )
    ).toBe("Could not save.");
    expect(
      formatActionErrorMessage(new Error("Venue name is required."), "Fallback")
    ).toBe("Venue name is required.");
    expect(
      formatActionErrorMessage(
        new DOMException("aborted", "AbortError"),
        "Fallback"
      )
    ).toBe("");

    // Malformed non-JSON response body handled gracefully
    const badRes = new Response("<html>502 Bad Gateway</html>", { status: 502 });
    expect(await safeParseJson(badRes)).toEqual({});

    // Keyed tab mounts reset state/modals on venue switches (UI-M1)
    const shellSrc = readFileSync(
      resolve(process.cwd(), "src/components/portal/owner/OwnerPortalShell.tsx"),
      "utf8"
    );
    expect(shellSrc).toContain("<BookingsTab\n              key={venueId}");
    expect(shellSrc).toContain("<VenueSettingsTab\n              key={venueId}");
    expect(shellSrc).toContain("<SchedulesHolidaysTab\n              key={venueId}");
    expect(shellSrc).toContain("<PricingTab key={venueId}");
    expect(shellSrc).toContain("<TeamTab key={venueId}");
    expect(shellSrc).toContain("key={`${selectedVenue.ownerId}:${venueId}`}");
    expect(shellSrc).toContain("AbortController");

    // Failed resource/package fetches are explicitly surfaced (UI-M2)
    const venueTabSrc = readFileSync(
      resolve(process.cwd(), "src/components/portal/owner/VenueSettingsTab.tsx"),
      "utf8"
    );
    expect(venueTabSrc).toContain("Failed to load grounds/resources.");
    expect(venueTabSrc).toContain("Failed to load bookable packages.");

    // Export button clearly states current-page scope (UI-L1)
    const financeTabSrc = readFileSync(
      resolve(process.cwd(), "src/components/portal/owner/FinanceTab.tsx"),
      "utf8"
    );
    expect(financeTabSrc).toContain("Export Page CSV");
    expect(financeTabSrc).not.toMatch(/>\s*Export CSV\s*</);
  });
});
