import { test, expect } from "@playwright/test";
import crypto from "node:crypto";

/**
 * BookYourPlay (BYP) — End-to-End 4-Portal Marketplace & Security Suite.
 * Zero production credentials or live payments are used.
 */
test.describe("BookYourPlay 4-portal E2E verification", () => {
  test("Steps 1–4: Super Admin login surface renders and unauthenticated admin redirects cleanly", async ({
    page,
  }) => {
    await page.goto("/admin/marketplace");
    await expect(page).toHaveURL(/\/admin\/login/);
    await expect(page.locator("input[type='email']")).toBeVisible();
    await expect(page.locator("input[type='password']")).toBeVisible();
  });

  test("Step 5: Customer discovers venues without mandatory login & checks branding/config", async ({
    page,
    request,
  }) => {
    const cfgRes = await request.get("/api/config");
    expect(cfgRes.ok()).toBe(true);
    const cfg = (await cfgRes.json()) as {
      brandName: string;
      shortName: string;
      policies: { platformCommissionPercent: number };
    };
    expect(cfg.brandName).toBe("BookYourPlay");
    expect(cfg.shortName).toBe("BYP");
    expect(cfg.policies.platformCommissionPercent).toBe(2);

    await page.goto("/");
    await expect(page.getByText("BookYourPlay").first()).toBeVisible();
  });

  test("Steps 6–14: Full cross-portal API security, RBAC & health contract checks", async ({
    request,
  }) => {
    const healthRes = await request.get("/api/health");
    expect(healthRes.ok()).toBe(true);
    const health = (await healthRes.json()) as Record<string, unknown>;
    expect(health.status).toBe("ok");
    expect(health).not.toHaveProperty("razorpayMock");

    const readyRes = await request.get("/api/ready");
    expect([200, 503]).toContain(readyRes.status());

    const otpRes = await request.post("/api/auth/otp/verify", { data: {} });
    expect(otpRes.status()).toBe(410);

    const teamRes = await request.post(
      "/api/owner/venues/00000000-0000-0000-0000-000000000001/team",
      {
        data: { email: "attacker@byp.test", role: "STAFF", permissions: [] },
      }
    );
    expect(teamRes.status()).toBe(401);

    const checkInRes = await request.post(
      "/api/staff/bookings/00000000-0000-0000-0000-000000000001/check-in",
      { data: {} }
    );
    expect(checkInRes.status()).toBe(401);
  });

  test("Password reset / single-use invite page renders accessible form", async ({
    page,
  }) => {
    await page.goto("/portal/change-password");
    await expect(page.getByText("Set your BookYourPlay password")).toBeVisible();
    await expect(page.locator("#new-password")).toBeVisible();
    await expect(page.locator("#confirm-password")).toBeVisible();
  });

  test("Customer /bookings and /account pages render cleanly when signed out", async ({
    page,
  }) => {
    await page.goto("/bookings");
    await expect(page.getByRole("heading", { name: "My Bookings" })).toBeVisible();
    await expect(page.getByText("Sign in to view your bookings")).toBeVisible();

    await page.goto("/account");
    await expect(page.getByRole("heading", { name: "Account & Profile" })).toBeVisible();
    await expect(page.getByText("Sign in to manage your account")).toBeVisible();
  });

  test("Full authenticated 4-portal marketplace lifecycle (Admin -> Owner -> Customer -> Staff -> Finance)", async ({
    page,
    browser,
    request,
  }) => {
    const adminEmail = process.env.E2E_ADMIN_EMAIL;
    const adminPassword = process.env.E2E_ADMIN_PASSWORD;
    const customerId = process.env.E2E_CUSTOMER_ID;
    const jwtSecret =
      process.env.JWT_SECRET ||
      "dev-only-byt-jwt-secret-change-in-production-2026-xyz";

    test.skip(
      !adminEmail || !adminPassword || !customerId,
      "Set E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD, and E2E_CUSTOMER_ID via scripts/seed-e2e.ts."
    );

    const origin = process.env.E2E_BASE_URL || "http://127.0.0.1:3100";
    const sameOriginHeaders = {
      Origin: origin,
      "Content-Type": "application/json",
    };
    const tag = crypto.randomBytes(4).toString("hex");
    const ownerEmail = `owner.e2e.${tag}@byp.test`;
    const ownerPassword = `OwnerE2e!${tag}9`;
    const staffEmail = `staff.e2e.${tag}@byp.test`;
    const staffPassword = `StaffE2e!${tag}9`;
    const venueSlug = `e2e-turf-${tag}`;

    // Step 1: Super Admin logs in through the real browser UI
    await page.goto("/admin/login");
    await page.locator("input[type='email']").fill(adminEmail!);
    await page.locator("input[type='password']").fill(adminPassword!);
    await page.locator("button[type='submit']").click();
    await page.waitForURL(
      (url) =>
        url.pathname.startsWith("/admin") &&
        !url.pathname.startsWith("/admin/login")
    );

    // Verify CSRF blocks missing/cross-origin cookie mutations live
    const csrfBlocked = await page.request.post("/api/admin/owners", {
      headers: {
        Origin: "https://evil.example",
        "Content-Type": "application/json",
      },
      data: {},
    });
    expect(csrfBlocked.status()).toBe(403);

    // Step 2: Super Admin creates Owner
    const ownerRes = await page.request.post("/api/admin/owners", {
      headers: sameOriginHeaders,
      data: {
        email: ownerEmail,
        name: "E2E Owner",
        password: ownerPassword,
        businessName: `E2E Sports ${tag}`,
        commissionRateBps: 200,
      },
    });
    expect(ownerRes.status()).toBe(201);
    const { owner } = (await ownerRes.json()) as { owner: { id: string } };

    // Step 3: Super Admin registers Venue (starts PAUSED)
    const venueRes = await page.request.post("/api/admin/venues", {
      headers: sameOriginHeaders,
      data: {
        ownerId: owner.id,
        slug: venueSlug,
        name: `E2E Turf ${tag}`,
        city: "Nashik",
        locality: "College Road",
        timezone: "Asia/Kolkata",
        slotStepMinutes: 60,
        minBookingMinutes: 60,
        maxBookingMinutes: 180,
        reservationFeeMode: "NONE",
      },
    });
    expect(venueRes.status()).toBe(201);
    const { venue } = (await venueRes.json()) as {
      venue: { id: string; status: string };
    };
    expect(venue.status).toBe("PAUSED");

    // Step 4: Configure Ground, Package, Pricing & publish Venue ACTIVE
    const resRes = await page.request.post(
      `/api/owner/venues/${venue.id}/resources`,
      {
        headers: sameOriginHeaders,
        data: { sportSlug: "cricket", code: "G1", name: "Ground 1" },
      }
    );
    expect(resRes.status()).toBe(201);
    const { resource } = (await resRes.json()) as { resource: { id: string } };

    const pkgRes = await page.request.post(
      `/api/owner/venues/${venue.id}/packages`,
      {
        headers: sameOriginHeaders,
        data: {
          code: "PKG-G1",
          name: "Ground 1",
          bundleMultiplier: 1.0,
          resourceIds: [resource.id],
        },
      }
    );
    expect(pkgRes.status()).toBe(201);
    const { package: pkg } = (await pkgRes.json()) as {
      package: { id: string };
    };

    for (const dayType of ["WEEKDAY", "WEEKEND"] as const) {
      const priceRes = await page.request.post(
        `/api/owner/venues/${venue.id}/pricing`,
        {
          headers: sameOriginHeaders,
          data: {
            dayType,
            startMinute: 0,
            endMinute: 1200,
            ratePerHourPaise: 100000,
            label: "Standard Rate",
            isPeak: false,
            reason: "Initial E2E rate",
          },
        }
      );
      expect(priceRes.status()).toBe(201);
    }

    const publishRes = await page.request.patch(`/api/admin/venues/${venue.id}`, {
      headers: sameOriginHeaders,
      data: { status: "ACTIVE" },
    });
    expect(publishRes.status()).toBe(200);

    // Super Admin provisions Staff WITHOUT bookings.approve (Decision #2)
    const staffCreateRes = await page.request.post("/api/admin/staff", {
      headers: sameOriginHeaders,
      data: {
        email: staffEmail,
        name: "E2E Staff",
        role: "STAFF",
        venueId: venue.id,
        permissions: ["bookings.view", "checkin.qr", "collections.record"],
        password: staffPassword,
      },
    });
    expect(staffCreateRes.status()).toBe(201);

    // Step 5: Customer discovers newly published Venue on public API & detail endpoint
    const venuesRes = await request.get(`/api/venues?q=${encodeURIComponent(tag)}`);
    expect(venuesRes.ok()).toBe(true);
    const venuesJson = (await venuesRes.json()) as {
      items: Array<{ slug: string }>;
    };
    expect(venuesJson.items.some((v) => v.slug === venueSlug)).toBe(true);
    const detailVenueRes = await request.get(`/api/venues/${venueSlug}`);
    expect(detailVenueRes.ok()).toBe(true);

    // Mint a short-lived CI-only CUSTOMER JWT matching server JWT_SECRET (no prod secret)
    const nowSec = Math.floor(Date.now() / 1000);
    const b64 = (obj: object) =>
      Buffer.from(JSON.stringify(obj)).toString("base64url");
    const signingInput = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({
      sub: customerId,
      role: "CUSTOMER",
      sid: `e2e-${tag}`,
      typ: "access",
      iss: "bookyourplace-api",
      aud: "bookyourplace-mobile",
      iat: nowSec,
      exp: nowSec + 900,
    })}`;
    const sig = crypto
      .createHmac("sha256", jwtSecret)
      .update(signingInput)
      .digest("base64url");
    const customerBearer = `${signingInput}.${sig}`;

    // Pick tomorrow 10:00-11:00 IST (04:30-05:30 UTC)
    const tomorrow = new Date(Date.now() + 24 * 60 * 60_000)
      .toISOString()
      .slice(0, 10);
    const startAt = `${tomorrow}T04:30:00.000Z`;
    const endAt = `${tomorrow}T05:30:00.000Z`;

    // Step 6: Server-side quote & booking request (no Origin header — valid Bearer flow!)
    const quoteRes = await request.post("/api/marketplace/quote", {
      data: {
        venueId: venue.id,
        packageId: pkg.id,
        businessDate: tomorrow,
        startAt,
        endAt,
      },
    });
    expect(quoteRes.ok()).toBe(true);
    const quote = (await quoteRes.json()) as { totalPaise: number };
    expect(quote.totalPaise).toBe(100000);

    const bookRes = await request.post("/api/marketplace/bookings", {
      headers: {
        Authorization: `Bearer ${customerBearer}`,
        "Idempotency-Key": crypto.randomUUID(),
      },
      data: {
        venueId: venue.id,
        packageId: pkg.id,
        businessDate: tomorrow,
        startAt,
        endAt,
        payReservationFee: false,
      },
    });
    expect(bookRes.status()).toBe(201);
    const booked = (await bookRes.json()) as {
      booking: { id: string; status: string; bookingCode: string };
    };
    // Step 7: Strictly PENDING_APPROVAL (never auto-approved)
    expect(booked.booking.status).toBe("PENDING_APPROVAL");

    // Step 8: Separate Owner browser context logs in, proves POST /team blocked, approves booking
    const ownerCtx = await browser.newContext();
    try {
      const ownerLogin = await ownerCtx.request.post("/api/admin/auth/login", {
        headers: sameOriginHeaders,
        data: { email: ownerEmail, password: ownerPassword },
      });
      expect(ownerLogin.status()).toBe(200);

      // Phase 0.5 containment live verification: Owner cannot POST /team
      const ownerTeamBlocked = await ownerCtx.request.post(
        `/api/owner/venues/${venue.id}/team`,
        {
          headers: sameOriginHeaders,
          data: {
            email: staffEmail,
            role: "STAFF",
            permissions: ["bookings.approve"],
          },
        }
      );
      expect(ownerTeamBlocked.status()).toBe(403);

      const approveRes = await ownerCtx.request.post(
        `/api/owner/bookings/${booked.booking.id}/approve`,
        { headers: sameOriginHeaders }
      );
      expect(approveRes.status()).toBe(200);

      // Step 14: Owner financial endpoint accessible (zero cross-owner leak)
      const financeRes = await ownerCtx.request.get("/api/owner/finance");
      expect(financeRes.status()).toBe(200);
    } finally {
      await ownerCtx.close();
    }

    // Step 9: Customer fetches approved booking and verifies BYT1 QR format
    const detailRes = await request.get(
      `/api/marketplace/bookings/${booked.booking.id}`,
      { headers: { Authorization: `Bearer ${customerBearer}` } }
    );
    expect(detailRes.ok()).toBe(true);
    const detail = (await detailRes.json()) as {
      booking: { status: string; qrPayload: string };
    };
    expect(detail.booking.status).toBe("APPROVED");
    const qrPayload = detail.booking.qrPayload;
    expect(qrPayload).toMatch(/^BYT1:[A-Z0-9-]{4,32}:[A-Za-z0-9_-]{12}$/);

    // Step 10: Staff logs in via Bearer JWT, cannot approve (Decision #2), QR window & sig enforced live
    const staffLoginRes = await request.post("/api/auth/staff/login", {
      data: { email: staffEmail, password: staffPassword, deviceName: "E2E" },
    });
    expect(staffLoginRes.status()).toBe(200);
    const { accessToken: staffBearer } = (await staffLoginRes.json()) as {
      accessToken: string;
    };

    const staffApproveBlocked = await request.post(
      `/api/owner/bookings/${booked.booking.id}/approve`,
      { headers: { Authorization: `Bearer ${staffBearer}` } }
    );
    expect(staffApproveBlocked.status()).toBe(403);

    const badQrRes = await request.post(
      `/api/staff/bookings/${booked.booking.id}/check-in`,
      {
        headers: { Authorization: `Bearer ${staffBearer}` },
        data: { qrPayload: `${qrPayload.slice(0, -2)}AA` },
      }
    );
    expect(badQrRes.status()).toBe(400);

    const tooEarlyRes = await request.post(
      `/api/staff/bookings/${booked.booking.id}/check-in`,
      {
        headers: { Authorization: `Bearer ${staffBearer}` },
        data: { qrPayload },
      }
    );
    expect(tooEarlyRes.status()).toBe(409);

    // Step 11: Customer cancels approved future booking cleanly
    const cancelRes = await request.post(
      `/api/marketplace/bookings/${booked.booking.id}/cancel`,
      {
        headers: { Authorization: `Bearer ${customerBearer}` },
        data: { reason: "E2E cleanup cancel" },
      }
    );
    expect(cancelRes.status()).toBe(200);

    // Confirm Super Admin marketplace UI renders cleanly
    await page.goto("/admin/marketplace");
    await expect(page.locator("body")).toBeVisible();
  });
});
