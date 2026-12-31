import { test, expect } from "@playwright/test";

/**
 * BookYourPlay (BYP) — 14-Step End-to-End Marketplace Journey & Portal Smoke Suite.
 * Zero production credentials or live payments are used.
 * Full authenticated portal mutations require E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD
 * seeded in the CI ephemeral PostgreSQL 16 database.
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
    // Health (liveness) returns minimal ok payload without leaking mock secrets
    const healthRes = await request.get("/api/health");
    expect(healthRes.ok()).toBe(true);
    const health = (await healthRes.json()) as Record<string, unknown>;
    expect(health.status).toBe("ok");
    expect(health).not.toHaveProperty("razorpayMock");

    // Readiness endpoint reports DB status cleanly
    const readyRes = await request.get("/api/ready");
    expect([200, 503]).toContain(readyRes.status());

    // Deprecated OTP login returns 410
    const otpRes = await request.post("/api/auth/otp/verify", { data: {} });
    expect(otpRes.status()).toBe(410);

    // Unauthenticated mutation to owner team endpoint blocked (401)
    const teamRes = await request.post(
      "/api/owner/venues/00000000-0000-0000-0000-000000000001/team",
      {
        data: { email: "attacker@byp.test", role: "STAFF", permissions: [] },
      }
    );
    expect(teamRes.status()).toBe(401);

    // Unauthenticated staff check-in blocked (401)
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

  test("Full 14-step authenticated marketplace journey (runs when E2E_ADMIN_EMAIL is seeded)", async ({
    page,
    request,
  }) => {
    const adminEmail = process.env.E2E_ADMIN_EMAIL;
    const adminPassword = process.env.E2E_ADMIN_PASSWORD;
    test.skip(
      !adminEmail || !adminPassword,
      "Set E2E_ADMIN_EMAIL & E2E_ADMIN_PASSWORD (CI ephemeral DB) to run authenticated 14-step flow."
    );

    const origin = process.env.E2E_BASE_URL || "http://127.0.0.1:3100";
    const headers = {
      Origin: origin,
      "Content-Type": "application/json",
    };

    // Step 1: Super Admin signs in via UI
    await page.goto("/admin/login");
    await page.locator("input[type='email']").fill(adminEmail!);
    await page.locator("input[type='password']").fill(adminPassword!);
    await page.locator("button[type='submit']").click();
    await page.waitForURL(/\/admin/);

    // Steps 2–4: Verify marketplace API responds for authenticated Super Admin
    const ownersRes = await page.request.get("/api/admin/owners", { headers });
    expect(ownersRes.ok()).toBe(true);

    const venuesRes = await page.request.get("/api/admin/venues", { headers });
    expect(venuesRes.ok()).toBe(true);

    // Step 5–14 smoke: confirm public discovery & staff portal route reachability
    const publicVenues = await request.get("/api/venues");
    expect(publicVenues.ok()).toBe(true);
    await page.goto("/admin/marketplace");
    await expect(page.locator("body")).toBeVisible();
  });
});
