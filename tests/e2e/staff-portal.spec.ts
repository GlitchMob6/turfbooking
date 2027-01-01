import fs from "node:fs";
import path from "node:path";
import { test, expect, type BrowserContext, type Cookie, type Page } from "@playwright/test";

interface StaffE2EFixtures {
  password: string;
  todayIst: string;
  pageDate: string;
  venues: {
    a: { id: string; name: string };
    b: { id: string; name: string };
    c: { id: string; name: string };
  };
  accounts: {
    sa: string;
    owner: string;
    manager: string;
    staffFull: string;
    staffNoView: string;
    staffApproveOnly: string;
    staffCheckInOnly: string;
    staffCollectOnly: string;
    staffNoShowOnly: string;
  };
  bookings: {
    // Read-only (shared safely across B, C, F)
    viewPending: { id: string; bookingCode: string };
    viewApproved: { id: string; bookingCode: string };
    viewCheckedIn: { id: string; bookingCode: string };
    venueB: { id: string; bookingCode: string };
    venueC: { id: string; bookingCode: string };
    // Mutable exclusively by Test D
    qrReady: { id: string; bookingCode: string; qrPayload: string };
    manualReady: { id: string; bookingCode: string };
    tooEarly: { id: string; bookingCode: string };
    expiredWin: { id: string; bookingCode: string };
    // Mutable exclusively by Test E
    approve: { id: string; bookingCode: string };
    expired: { id: string; bookingCode: string };
    complete: { id: string; bookingCode: string };
    noShow: { id: string; bookingCode: string };
  };
}

const explicitFixturesPath = process.env.E2E_STAFF_FIXTURES_PATH?.trim() || "";
const fixturesPath =
  explicitFixturesPath || path.resolve(process.cwd(), ".e2e-staff-fixtures.json");

function isValidFixtures(data: unknown): data is StaffE2EFixtures {
  if (!data || typeof data !== "object") return false;
  const f = data as Partial<StaffE2EFixtures>;
  return Boolean(
    f.password &&
      f.pageDate &&
      f.venues?.a?.id &&
      f.venues?.b?.id &&
      f.venues?.c?.id &&
      f.accounts?.staffFull &&
      f.bookings?.viewPending?.id &&
      f.bookings?.viewApproved?.id &&
      f.bookings?.viewCheckedIn?.id &&
      f.bookings?.qrReady?.qrPayload &&
      f.bookings?.approve?.id &&
      f.bookings?.complete?.id &&
      f.bookings?.noShow?.id
  );
}

function loadFixtures(): StaffE2EFixtures | null {
  const mustExist = Boolean(process.env.CI) || Boolean(explicitFixturesPath);
  if (!fs.existsSync(fixturesPath)) {
    if (mustExist) {
      throw new Error(
        `Required Staff E2E fixtures file not found at "${fixturesPath}". Run scripts/seed-e2e-staff.ts before Playwright.`
      );
    }
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(fixturesPath, "utf8"));
  } catch (err) {
    throw new Error(
      `Invalid JSON in Staff E2E fixtures file "${fixturesPath}": ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (!isValidFixtures(parsed)) {
    throw new Error(
      `Staff E2E fixtures file "${fixturesPath}" is missing required fields.`
    );
  }
  return parsed;
}

const sessionCookieCache = new Map<string, Cookie[]>();

async function loginAs(page: Page, email: string, password: string) {
  const cached = sessionCookieCache.get(email);
  if (cached) {
    await page.context().addCookies(cached);
    await page.goto("/portal/staff", { waitUntil: "domcontentloaded" });
    return;
  }
  await page.goto("/admin/login", { waitUntil: "networkidle" });
  await page.locator("input[type='email']").fill(email);
  await page.locator("input[type='password']").fill(password);
  await page.locator("button[type='submit']").click();
  await page.waitForURL((url) => !url.pathname.startsWith("/admin/login"), {
    timeout: 20_000,
  });
  const cookies = await page.context().cookies();
  sessionCookieCache.set(email, cookies);
}

async function applySessionIfCached(ctx: BrowserContext, email: string) {
  const cached = sessionCookieCache.get(email);
  if (cached) await ctx.addCookies(cached);
}

test.describe("Phase 5 Batch 4 — Ground Staff Portal E2E", () => {
  const fx = loadFixtures();

  test("A. Auth redirects for unauthenticated, OWNER, MANAGER, SUPER_ADMIN, and STAFF", async ({
    browser,
  }) => {
    test.skip(!fx, "Staff E2E fixtures file not provided.");
    const f = fx!;

    // Unauthenticated -> /admin/login
    const unauthCtx = await browser.newContext();
    const unauthPage = await unauthCtx.newPage();
    await unauthPage.goto("/portal/staff");
    await expect(unauthPage).toHaveURL(/\/admin\/login/);
    await unauthCtx.close();

    // OWNER -> /portal/owner
    const ownerCtx = await browser.newContext();
    const ownerPage = await ownerCtx.newPage();
    await loginAs(ownerPage, f.accounts.owner, f.password);
    await expect(ownerPage).toHaveURL(/\/portal\/owner/, { timeout: 20_000 });
    await ownerCtx.close();

    // MANAGER -> /portal/manager
    const mgrCtx = await browser.newContext();
    const mgrPage = await mgrCtx.newPage();
    await loginAs(mgrPage, f.accounts.manager, f.password);
    await expect(mgrPage).toHaveURL(/\/portal\/manager/, { timeout: 20_000 });
    await mgrCtx.close();

    // SUPER_ADMIN -> /admin after login, and /portal/staff redirects SUPER_ADMIN -> /admin/marketplace
    const saCtx = await browser.newContext();
    const saPage = await saCtx.newPage();
    await loginAs(saPage, f.accounts.sa, f.password);
    await expect(saPage).toHaveURL(/\/admin\/?$/, { timeout: 20_000 });
    await saPage.goto("/portal/staff");
    await expect(saPage).toHaveURL(/\/admin\/marketplace/, { timeout: 20_000 });
    await saCtx.close();

    // Also verify OWNER and MANAGER visiting /portal/staff redirect to their respective portals
    const ownerPortalCtx = await browser.newContext();
    await applySessionIfCached(ownerPortalCtx, f.accounts.owner);
    const op = await ownerPortalCtx.newPage();
    await op.goto("/portal/staff");
    await expect(op).toHaveURL(/\/portal\/owner/, { timeout: 20_000 });
    await ownerPortalCtx.close();

    const mgrPortalCtx = await browser.newContext();
    await applySessionIfCached(mgrPortalCtx, f.accounts.manager);
    const mp = await mgrPortalCtx.newPage();
    await mp.goto("/portal/staff");
    await expect(mp).toHaveURL(/\/portal\/manager/, { timeout: 20_000 });
    await mgrPortalCtx.close();

    // STAFF -> /portal/staff
    const staffCtx = await browser.newContext();
    const staffPage = await staffCtx.newPage();
    await loginAs(staffPage, f.accounts.staffFull, f.password);
    await expect(staffPage).toHaveURL(/\/portal\/staff/, { timeout: 20_000 });
    await expect(staffPage.getByText("Ground Staff Operations")).toBeVisible();
    await staffCtx.close();
  });

  test("B. Venue assignment scoping, no-view denied state, granular permissions, backend 403 & no owner finance", async ({
    browser,
  }) => {
    test.skip(!fx, "Staff E2E fixtures file not provided.");
    const f = fx!;

    // 1. Missing bookings.view -> denied state
    const noViewCtx = await browser.newContext();
    const noViewPage = await noViewCtx.newPage();
    await loginAs(noViewPage, f.accounts.staffNoView, f.password);
    await expect(noViewPage).toHaveURL(/\/portal\/staff/, { timeout: 20_000 });
    await expect(noViewPage.getByText("Booking view permission missing")).toBeVisible();
    await expect(noViewPage.getByText("Revenue Breakdown")).toHaveCount(0);
    await noViewCtx.close();

    // 2. Full staff on Turf A vs view-only on Turf B; Turf C unassigned
    const fullCtx = await browser.newContext();
    const fullPage = await fullCtx.newPage();
    await loginAs(fullPage, f.accounts.staffFull, f.password);
    await expect(fullPage).toHaveURL(/\/portal\/staff/, { timeout: 20_000 });
    await expect(fullPage.getByRole("table").getByText(f.bookings.viewPending.bookingCode)).toBeVisible();

    const options = await fullPage.locator("#staff-venue-select option").allTextContents();
    expect(options).toContain("Staff Turf A");
    expect(options).toContain("Staff Turf B");
    expect(options).not.toContain("Staff Turf C (Unassigned)");

    // Zero Owner finance/commission/pricing/settings/team UI
    for (const forbidden of [
      "Revenue Breakdown",
      "Commission Balance",
      "Export Page CSV",
      "Pricing Rules",
      "Venue Settings",
      "Team Members",
    ]) {
      await expect(fullPage.getByText(forbidden)).toHaveCount(0);
    }

    // Direct API access to unassigned Turf C denied (403)
    const unassignedListStatus = await fullPage.evaluate(async (venueId) => {
      const res = await fetch(`/api/staff/bookings?venueId=${venueId}&limit=50&offset=0`);
      return res.status;
    }, f.venues.c.id);
    expect(unassignedListStatus).toBe(403);

    const unassignedLookupStatus = await fullPage.evaluate(async (code) => {
      const res = await fetch("/api/staff/bookings/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingCode: code }),
      });
      return res.status;
    }, f.bookings.venueC.bookingCode);
    expect(unassignedLookupStatus).toBe(403);

    // Switching to Turf B (view-only) hides all action buttons
    await fullPage.locator("#staff-venue-select").selectOption(f.venues.b.id);
    await expect(fullPage.getByRole("table").getByText(f.bookings.venueB.bookingCode)).toBeVisible();
    await expect(fullPage.getByRole("button", { name: "Scan QR / Code" })).toHaveCount(0);
    await expect(fullPage.getByRole("button", { name: /^Approve$/ })).toHaveCount(0);
    await expect(fullPage.getByRole("button", { name: /^Decline$/ })).toHaveCount(0);
    await fullCtx.close();

    // 3. Individual granular permissions tested independently (against read-only bookings!)
    const cases: Array<{
      email: string;
      visible: string[];
      hidden: string[];
      blockedUrl: string;
      blockedBody: string;
    }> = [
      {
        email: f.accounts.staffApproveOnly,
        visible: ["Approve", "Decline"],
        hidden: ["Scan QR / Code", "Check In", "No-Show", "Complete & Collect"],
        blockedUrl: `/api/staff/bookings/${f.bookings.viewApproved.id}/check-in`,
        blockedBody: "{}",
      },
      {
        email: f.accounts.staffCheckInOnly,
        visible: ["Scan QR / Code", "Check In"],
        hidden: ["Approve", "Decline", "No-Show", "Complete & Collect"],
        blockedUrl: `/api/owner/bookings/${f.bookings.viewPending.id}/approve`,
        blockedBody: "{}",
      },
      {
        email: f.accounts.staffCollectOnly,
        visible: ["Complete & Collect"],
        hidden: ["Scan QR / Code", "Approve", "Decline", "Check In", "No-Show"],
        blockedUrl: `/api/staff/bookings/${f.bookings.viewApproved.id}/no-show`,
        blockedBody: "{}",
      },
      {
        email: f.accounts.staffNoShowOnly,
        visible: ["No-Show"],
        hidden: ["Scan QR / Code", "Approve", "Decline", "Check In", "Complete & Collect"],
        blockedUrl: `/api/staff/bookings/${f.bookings.viewCheckedIn.id}/complete`,
        blockedBody: JSON.stringify({
          actualCollectedPaise: 100000,
          collectionMethod: "UPI",
        }),
      },
    ];

    for (const c of cases) {
      const ctx = await browser.newContext();
      const p = await ctx.newPage();
      await loginAs(p, c.email, f.password);
      await expect(p).toHaveURL(/\/portal\/staff/, { timeout: 20_000 });
      await expect(p.getByRole("table").getByText(f.bookings.viewPending.bookingCode)).toBeVisible();
      for (const label of c.visible) {
        await expect(
          p.getByRole("table").getByRole("button", { name: new RegExp(`^${label}$`) }).first().or(
            p.getByRole("button", { name: new RegExp(`^${label}$`) }).first()
          )
        ).toBeVisible();
      }
      for (const label of c.hidden) {
        await expect(p.getByRole("button", { name: new RegExp(`^${label}$`) })).toHaveCount(0);
      }
      const blockedStatus = await p.evaluate(
        async ({ url, body }) => {
          const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
          });
          return res.status;
        },
        { url: c.blockedUrl, body: c.blockedBody }
      );
      expect(blockedStatus).toBe(403);
      await ctx.close();
    }
  });

  test("C. Booking queue: KPIs, filters, search, pagination, empty, error/retry, stale race guard & polling", async ({
    browser,
  }) => {
    test.skip(!fx, "Staff E2E fixtures file not provided.");
    const f = fx!;

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await loginAs(page, f.accounts.staffFull, f.password);
    await expect(page).toHaveURL(/\/portal\/staff/, { timeout: 20_000 });
    await expect(page.getByRole("table").getByText(f.bookings.viewPending.bookingCode)).toBeVisible();

    // Pagination on pageDate (55 bookings: 50 + 5)
    await page.locator("#staff-date-input").fill(f.pageDate);
    await expect(page.getByText("Showing 1–50 of 55")).toBeVisible();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByText("Showing 51–55 of 55")).toBeVisible();
    await page.getByRole("button", { name: "Prev", exact: true }).click();
    await expect(page.getByText("Showing 1–50 of 55")).toBeVisible();

    // Status filter + search
    await page.getByLabel("Filter by booking status").selectOption("COMPLETED");
    await expect(page.getByText(/Booking Queue \(27\)/)).toBeVisible();
    await page.getByLabel("Filter by booking status").selectOption("ALL");
    await page.getByLabel("Search bookings").fill("GP-PG-55");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page.getByRole("table").getByText("GP-PG-55")).toBeVisible();
    await page.getByRole("button", { name: "Clear" }).click();
    await expect(page.getByText("Showing 1–50 of 55")).toBeVisible();

    // Empty state
    await page.locator("#staff-date-input").fill("2028-04-01");
    await expect(
      page.getByText("No bookings match the selected venue, date, and filters.")
    ).toBeVisible();

    // Simulated 500 error + Retry recovery
    let failOnce = true;
    await page.route("**/api/staff/bookings**", async (route) => {
      if (failOnce) {
        failOnce = false;
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "Simulated queue outage" }),
        });
        return;
      }
      await route.continue();
    });
    await page.getByRole("button", { name: "Today" }).click();
    await expect(page.getByText("Simulated queue outage")).toBeVisible();
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("table").getByText(f.bookings.viewPending.bookingCode)).toBeVisible();
    await page.unroute("**/api/staff/bookings**");

    // Stale-response race guard: delay Turf A response, switch quickly to Turf B
    await page.route("**/api/staff/bookings**", async (route) => {
      if (route.request().url().includes(`venueId=${f.venues.a.id}`)) {
        await new Promise((r) => setTimeout(r, 1200));
      }
      await route.continue();
    });
    await page.getByRole("button", { name: "Refresh bookings" }).click();
    await page.locator("#staff-venue-select").selectOption(f.venues.b.id);
    await expect(page.getByRole("table").getByText(f.bookings.venueB.bookingCode)).toBeVisible();
    await page.waitForTimeout(1500);
    // Delayed Turf A row must NEVER overwrite Turf B
    await expect(page.getByRole("table").getByText(f.bookings.venueB.bookingCode)).toBeVisible();
    await expect(page.getByRole("table").getByText(f.bookings.viewPending.bookingCode)).toHaveCount(0);
    await page.unroute("**/api/staff/bookings**");

    await ctx.close();
  });

  test("D. QR camera gating, failure states, cleanup, manual fallback, window checks & real check-in", async ({
    browser,
  }) => {
    test.skip(!fx, "Staff E2E fixtures file not provided.");
    const f = fx!;

    // 1. Camera permission NOT requested on modal open + error states (unsupported / denied / not found / busy)
    const errModes: Array<{ mode: string; expectedText: RegExp }> = [
      { mode: "unsupported", expectedText: /not supported/i },
      { mode: "denied", expectedText: /permission was denied/i },
      { mode: "notfound", expectedText: /No camera was found/i },
      { mode: "busy", expectedText: /in use by another app/i },
    ];

    for (const em of errModes) {
      const ctx = await browser.newContext();
      await ctx.addInitScript((mode) => {
        (window as unknown as { __gumCalls: number }).__gumCalls = 0;
        if (mode === "unsupported") {
          Object.defineProperty(navigator, "mediaDevices", {
            configurable: true,
            value: undefined,
          });
        } else {
          Object.defineProperty(navigator, "mediaDevices", {
            configurable: true,
            value: {
              enumerateDevices: async () => [],
              getUserMedia: async () => {
                (window as unknown as { __gumCalls: number }).__gumCalls += 1;
                const errName =
                  mode === "denied"
                    ? "NotAllowedError"
                    : mode === "notfound"
                      ? "NotFoundError"
                      : "NotReadableError";
                const err = new Error(errName);
                err.name = errName;
                throw err;
              },
            },
          });
        }
      }, em.mode);

      const p = await ctx.newPage();
      await loginAs(p, f.accounts.staffFull, f.password);
      await expect(p).toHaveURL(/\/portal\/staff/, { timeout: 20_000 });
      await p.getByRole("button", { name: "Scan QR / Code" }).click();
      await expect(p.getByRole("dialog")).toBeVisible();
      // Camera must NOT auto-start on modal open
      const beforeCalls = await p.evaluate(
        () => (window as unknown as { __gumCalls: number }).__gumCalls
      );
      expect(beforeCalls).toBe(0);

      await p.getByRole("button", { name: "Start Camera Scan" }).click();
      await expect(p.getByText(em.expectedText)).toBeVisible({ timeout: 10_000 });

      // Manual lookup remains usable even when camera fails
      await p.locator("#staff-manual-code").fill(f.bookings.tooEarly.bookingCode);
      await p.getByRole("button", { name: "Verify Code" }).click();
      await expect(p.getByText("Too early to check in")).toBeVisible();
      await expect(p.getByRole("button", { name: "Confirm Check-In" })).toBeDisabled();
      await ctx.close();
    }

    // 2. Verify active camera stream stops cleanly when modal closes
    {
      const camCtx = await browser.newContext();
      await camCtx.addInitScript(() => {
        (window as unknown as { __stoppedTracks: number }).__stoppedTracks = 0;
        Object.defineProperty(navigator, "mediaDevices", {
          configurable: true,
          value: {
            enumerateDevices: async () => [
              { kind: "videoinput", deviceId: "fake-cam-1", label: "Mock Camera", groupId: "g1", toJSON: () => ({}) },
            ],
            getUserMedia: async () => {
              const canvas = document.createElement("canvas");
              canvas.width = 320;
              canvas.height = 240;
              const stream = canvas.captureStream(10);
              for (const t of stream.getTracks()) {
                const origStop = t.stop.bind(t);
                t.stop = () => {
                  (window as unknown as { __stoppedTracks: number }).__stoppedTracks += 1;
                  origStop();
                };
              }
              return stream;
            },
          },
        });
      });
      const camPage = await camCtx.newPage();
      await loginAs(camPage, f.accounts.staffFull, f.password);
      await expect(camPage).toHaveURL(/\/portal\/staff/, { timeout: 20_000 });
      await camPage.getByRole("button", { name: "Scan QR / Code" }).click();
      await camPage.getByRole("button", { name: "Start Camera Scan" }).click();
      await expect(camPage.getByRole("button", { name: "Stop Camera" })).toBeVisible({
        timeout: 10_000,
      });
      await camPage.getByRole("button", { name: "Close dialog" }).click();
      await expect(camPage.getByRole("dialog")).toHaveCount(0);
      await camPage.waitForTimeout(300);
      const stopped = await camPage.evaluate(
        () => (window as unknown as { __stoppedTracks: number }).__stoppedTracks
      );
      expect(stopped).toBeGreaterThanOrEqual(1);
      await camCtx.close();
    }

    // 2b. Pending-start race: close modal BEFORE deferred getUserMedia resolves -> resolved stream MUST still be stopped
    {
      const raceCtx = await browser.newContext();
      await raceCtx.addInitScript(() => {
        const w = window as unknown as {
          __stoppedPendingTracks: number;
          __resolveGum: (() => void) | null;
        };
        w.__stoppedPendingTracks = 0;
        w.__resolveGum = null;
        Object.defineProperty(navigator, "mediaDevices", {
          configurable: true,
          value: {
            enumerateDevices: async () => [
              { kind: "videoinput", deviceId: "fake-cam-race", label: "Race Camera", groupId: "g1", toJSON: () => ({}) },
            ],
            getUserMedia: () =>
              new Promise<MediaStream>((resolve) => {
                w.__resolveGum = () => {
                  const canvas = document.createElement("canvas");
                  canvas.width = 160;
                  canvas.height = 120;
                  const stream = canvas.captureStream(5);
                  for (const t of stream.getTracks()) {
                    const origStop = t.stop.bind(t);
                    t.stop = () => {
                      w.__stoppedPendingTracks += 1;
                      origStop();
                    };
                  }
                  resolve(stream);
                };
              }),
          },
        });
      });
      const racePage = await raceCtx.newPage();
      await loginAs(racePage, f.accounts.staffFull, f.password);
      await expect(racePage).toHaveURL(/\/portal\/staff/, { timeout: 20_000 });
      await racePage.getByRole("button", { name: "Scan QR / Code" }).click();
      await racePage.getByRole("button", { name: "Start Camera Scan" }).click();
      await racePage.waitForFunction(
        () => typeof (window as unknown as { __resolveGum?: unknown }).__resolveGum === "function",
        null,
        { timeout: 10_000 }
      );
      // Close modal while getUserMedia is STILL pending
      await racePage.getByRole("button", { name: "Close dialog" }).click();
      await expect(racePage.getByRole("dialog")).toHaveCount(0);
      // Now resolve getUserMedia and verify track.stop() still fires cleanly
      await racePage.evaluate(() => {
        (window as unknown as { __resolveGum: () => void }).__resolveGum();
      });
      await racePage.waitForTimeout(400);
      const stoppedPending = await racePage.evaluate(
        () => (window as unknown as { __stoppedPendingTracks: number }).__stoppedPendingTracks
      );
      expect(stoppedPending).toBeGreaterThanOrEqual(1);
      await raceCtx.close();
    }

    // 3. Real lookup validations + manual fallback reason + real QR check-in + duplicate submit guard
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await loginAs(page, f.accounts.staffFull, f.password);
    await expect(page).toHaveURL(/\/portal\/staff/, { timeout: 20_000 });
    await page.getByRole("button", { name: "Scan QR / Code" }).click();

    // Malformed QR & invalid URL rejected client-side
    await page.locator("#staff-manual-code").fill("https://evil.example/pay");
    await page.getByRole("button", { name: "Verify Code" }).click();
    await expect(page.getByText(/Unrecognized QR format/i)).toBeVisible();

    // Expired window -> disabled Check In
    await page.locator("#staff-manual-code").fill(f.bookings.expiredWin.bookingCode);
    await page.getByRole("button", { name: "Verify Code" }).click();
    await expect(page.getByText("Check-in window expired")).toBeVisible();
    await expect(page.getByRole("button", { name: "Confirm Check-In" })).toBeDisabled();

    // Manual ready booking -> requires reason >= 3 chars before enabling Confirm Check-In
    await page.locator("#staff-manual-code").fill(f.bookings.manualReady.bookingCode);
    await page.getByRole("button", { name: "Verify Code" }).click();
    await expect(page.getByText("Ready for check-in")).toBeVisible();
    await expect(page.getByRole("button", { name: "Confirm Check-In" })).toBeDisabled();
    await page.locator("#staff-manual-reason").fill("Camera cracked on desk phone");
    await page.getByRole("button", { name: "Confirm Check-In" }).click();
    await expect(
      page.getByText(`Checked in ${f.bookings.manualReady.bookingCode}.`)
    ).toBeVisible();

    // Re-lookup already checked-in booking -> disabled Confirm Check-In
    await page.getByRole("button", { name: "Scan QR / Code" }).click();
    await page.locator("#staff-manual-code").fill(f.bookings.manualReady.bookingCode);
    await page.getByRole("button", { name: "Verify Code" }).click();
    await expect(page.getByText("Already checked in")).toBeVisible();
    await expect(page.getByRole("button", { name: "Confirm Check-In" })).toBeDisabled();

    // Valid signed BYT1 QR lookup & check-in
    await page.locator("#staff-manual-code").fill(f.bookings.qrReady.qrPayload);
    await page.getByRole("button", { name: "Verify Code" }).click();
    await expect(page.getByText("Ready for check-in")).toBeVisible();
    // QR flow does NOT show manual fallback reason input
    await expect(page.locator("#staff-manual-reason")).toHaveCount(0);
    let checkInPosts = 0;
    await page.route(`**/api/staff/bookings/${f.bookings.qrReady.id}/check-in`, async (route) => {
      checkInPosts += 1;
      await route.continue();
    });
    await page.getByRole("button", { name: "Confirm Check-In" }).click();
    await expect(
      page.getByText(`Checked in ${f.bookings.qrReady.bookingCode}.`)
    ).toBeVisible();
    expect(checkInPosts).toBe(1);

    await ctx.close();
  });

  test("E. Booking actions: approve, expired reject, complete+collect+variance+max cap, no-show & error preservation", async ({
    browser,
  }) => {
    test.skip(!fx, "Staff E2E fixtures file not provided.");
    const f = fx!;

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await loginAs(page, f.accounts.staffFull, f.password);
    await expect(page).toHaveURL(/\/portal\/staff/, { timeout: 20_000 });
    await expect(page.getByRole("table").getByText(f.bookings.approve.bookingCode)).toBeVisible();

    // 1. Expired PENDING_APPROVAL cannot be approved, CAN still be rejected
    const expRow = page.locator("tr", { hasText: f.bookings.expired.bookingCode });
    await expect(expRow.getByRole("button", { name: "Expired" })).toBeDisabled();
    await expRow.getByRole("button", { name: "Decline" }).click();
    await expect(page.getByRole("button", { name: "Decline & Refund" })).toBeDisabled();
    await page.locator("#staff-reject-reason").fill("Approval deadline passed");
    await page.getByRole("button", { name: "Decline & Refund" }).click();
    await expect(
      page.getByText(`Rejected ${f.bookings.expired.bookingCode}`)
    ).toBeVisible();

    // 2. Approve valid pending booking
    const appRow = page.locator("tr", { hasText: f.bookings.approve.bookingCode });
    await appRow.getByRole("button", { name: "Approve" }).click();
    await page.getByRole("button", { name: "Approve Booking" }).click();
    await expect(
      page.getByText(`Approved ${f.bookings.approve.bookingCode}`)
    ).toBeVisible();

    // 3. Complete & Collect: no preselected method, ₹10,00,000 cap, variance reason mandatory
    const comRow = page.locator("tr", { hasText: f.bookings.complete.bookingCode });
    await comRow.getByRole("button", { name: "Complete & Collect" }).click();
    for (const m of ["Cash", "UPI", "Card", "Other"]) {
      await expect(page.getByRole("button", { name: m })).toHaveAttribute(
        "aria-pressed",
        "false"
      );
    }
    await expect(
      page.getByRole("button", { name: "Complete & Issue Receipt" })
    ).toBeDisabled();

    // Over-max cap error
    await page.locator("#staff-collect-amount").fill("1000000.01");
    await expect(page.getByText(/cannot exceed ₹10,00,000/i)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Complete & Issue Receipt" })
    ).toBeDisabled();

    // Variance amount requires reason >= 3 chars
    await page.locator("#staff-collect-amount").fill("750");
    await page.getByRole("button", { name: "UPI" }).click();
    await expect(page.getByText(/Variance of/i)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Complete & Issue Receipt" })
    ).toBeDisabled();
    await page.locator("#staff-variance-reason").fill("Rain reduced play time");
    await page.getByRole("button", { name: "Complete & Issue Receipt" }).click();
    await expect(
      page.getByText(`Completed ${f.bookings.complete.bookingCode}`)
    ).toBeVisible();

    // 4. No-show: simulated error preserves modal & venue context, then real submit succeeds
    const nosRow = page.locator("tr", { hasText: f.bookings.noShow.bookingCode });
    await nosRow.getByRole("button", { name: "No-Show" }).click();
    await expect(page.getByText(/forfeited per disclosed terms/i)).toBeVisible();

    let failNoShow = true;
    await page.route(`**/api/staff/bookings/${f.bookings.noShow.id}/no-show`, async (route) => {
      if (failNoShow) {
        failNoShow = false;
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "Simulated no-show error" }),
        });
        return;
      }
      await route.continue();
    });
    await page.getByRole("button", { name: "Mark No-Show" }).click();
    await expect(page.getByText("Simulated no-show error")).toBeVisible();
    await expect(page.locator("#staff-venue-select")).toHaveValue(f.venues.a.id);

    await page.getByRole("button", { name: "Mark No-Show" }).click();
    await expect(
      page.getByText(`Marked ${f.bookings.noShow.bookingCode} as NO_SHOW.`)
    ).toBeVisible();
    await page.unroute(`**/api/staff/bookings/${f.bookings.noShow.id}/no-show`);

    await ctx.close();
  });

  test("F. Mobile 375x812 cards, zero horizontal overflow, 44px touch targets & modal Escape keyboard close", async ({
    browser,
  }) => {
    test.skip(!fx, "Staff E2E fixtures file not provided.");
    const f = fx!;

    const ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const page = await ctx.newPage();
    await loginAs(page, f.accounts.staffFull, f.password);
    await expect(page).toHaveURL(/\/portal\/staff/, { timeout: 20_000 });
    await expect(page.locator("article").first()).toBeVisible();

    // No horizontal overflow
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(1);

    // 44px touch targets on primary interactive controls
    const scanBox = await page.getByRole("button", { name: "Scan QR / Code" }).boundingBox();
    expect(scanBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    const refreshBox = await page.getByRole("button", { name: "Refresh bookings" }).boundingBox();
    expect(refreshBox?.height ?? 0).toBeGreaterThanOrEqual(44);

    // Modal Escape key closes cleanly
    await page.getByRole("button", { name: "Scan QR / Code" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await ctx.close();
  });
});
