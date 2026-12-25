/**
 * End-to-end live API & security smoke test against a running server.
 * Usage: node scripts/e2e-smoke.mjs http://localhost:3000
 */
const BASE = process.argv[2] || "http://localhost:3000";

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

function getSetCookies(res) {
  const raw = res.headers.getSetCookie?.() || [];
  return raw.map((c) => c.split(";")[0]).join("; ");
}

async function req(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, text, json, cookies: getSetCookies(res), res };
}

async function main() {
  console.log(`Running E2E smoke & security tests against ${BASE} ...`);

  // 1. Health check
  const health = await req("/api/health");
  assert(health.status === 200 && health.json?.status === "ok", `health failed: ${health.status}`);
  console.log(`  [PASS] /api/health (driver=${health.json.driver}, gist=${health.json.hasGistConstraint})`);

  // 2. SSR homepage
  const home = await fetch(`${BASE}/`);
  const homeHtml = await home.text();
  assert(home.status === 200 && homeHtml.includes("GreenPitch"), "SSR home failed");
  console.log("  [PASS] GET / renders GreenPitch Arena");

  // 3. Availability structure
  const avail = await req("/api/availability");
  assert(avail.status === 200, `availability status ${avail.status}`);
  assert(avail.json.turfs.length === 3, "expected 3 turfs A, B, C");
  const totalGrounds = avail.json.turfs.reduce((a, t) => a + t.grounds.length, 0);
  assert(totalGrounds === 6, `expected 6 grounds, got ${totalGrounds}`);
  assert(avail.json.slotsMeta.length === 40, `expected 40 slots, got ${avail.json.slotsMeta.length}`);
  assert(avail.json.bookableDates.length >= 5, "expected at least 5 bookable dates");
  console.log("  [PASS] /api/availability (3 turfs, 6 grounds, 40 slots, 5-day window)");

  // 4. Forged webhook rejected
  const forged = await req("/api/webhooks/razorpay", {
    method: "POST",
    headers: { "x-razorpay-signature": "deadbeef" },
    body: JSON.stringify({ event: "payment.captured" }),
  });
  assert(forged.status === 401, `forged webhook expected 401, got ${forged.status}`);
  console.log("  [PASS] Forged Razorpay webhook rejected (401)");

  // 5. Cron secret enforced
  const cronBad = await req("/api/internal/expire-holds");
  assert(cronBad.status === 401, `cron bad expected 401, got ${cronBad.status}`);
  const cronGood = await req("/api/internal/expire-holds", {
    headers: {
      Authorization: `Bearer ${process.env.CRON_SECRET || "dev-only-greenpitch-cron-secret-do-not-use-in-prod-2026"}`,
    },
  });
  assert(cronGood.status === 200 && cronGood.json?.ok === true, `cron good failed: ${cronGood.status}`);
  console.log("  [PASS] Cron auth enforced (401 unauth / 200 authorized)");

  // 6. Unauthenticated admin schedule rejected
  const adminUnauth = await req("/api/admin/schedule");
  assert(adminUnauth.status === 401, `unauth admin expected 401, got ${adminUnauth.status}`);
  console.log("  [PASS] Unauthenticated /api/admin/schedule rejected (401)");

  // 7. Customer OTP login + username setup
  const testPhone = `98${Math.floor(10000000 + Math.random() * 89999999)}`;
  const otpReq = await req("/api/auth/otp/request", {
    method: "POST",
    body: JSON.stringify({ phone: testPhone }),
  });
  assert(otpReq.status === 200 && otpReq.json?.devOtp, `otp req failed: ${otpReq.status} ${otpReq.text}`);

  const otpVerify = await req("/api/auth/otp/verify", {
    method: "POST",
    body: JSON.stringify({ phone: testPhone, code: otpReq.json.devOtp }),
  });
  assert(otpVerify.status === 200 && otpVerify.cookies, `otp verify failed: ${otpVerify.status}`);
  const userCookie = otpVerify.cookies;

  const setName = await req("/api/auth/profile", {
    method: "PATCH",
    headers: { Cookie: userCookie },
    body: JSON.stringify({ username: "SmokePlayer" }),
  });
  assert(setName.status === 200 && setName.json?.user?.username === "SmokePlayer", "profile update failed");
  console.log("  [PASS] Mobile OTP login + username setup works");

  // 8. STAFF RBAC checks
  const staffLogin = await req("/api/admin/auth/login", {
    method: "POST",
    body: JSON.stringify({
      email: "staff@greenpitch.in",
      password: "Staff@GreenPitch2026!",
    }),
  });
  assert(staffLogin.status === 200 && staffLogin.cookies, `staff login failed: ${staffLogin.status}`);
  const staffCookie = staffLogin.cookies;

  const staffSched = await req("/api/admin/schedule", { headers: { Cookie: staffCookie } });
  assert(staffSched.status === 200, `staff schedule failed: ${staffSched.status}`);
  const staffPricing = await req("/api/admin/pricing", { headers: { Cookie: staffCookie } });
  assert(staffPricing.status === 403, `staff pricing should be 403, got ${staffPricing.status}`);
  const staffUsers = await req("/api/admin/staff", { headers: { Cookie: staffCookie } });
  assert(staffUsers.status === 403, `staff users should be 403, got ${staffUsers.status}`);
  console.log("  [PASS] Staff RBAC enforced (200 floor grid, 403 pricing & staff)");

  // 9. Cross-midnight offline booking by STAFF + conflict check by player
  const futureDate = avail.json.bookableDates[avail.json.bookableDates.length - 1].date;
  const futureAvail = await req(`/api/availability?date=${futureDate}`);
  const turfB = futureAvail.json.turfs.find((t) => t.code === "B");
  const groundB1 = turfB.grounds[0];
  const slot2330 = futureAvail.json.slotsMeta.find((s) => s.startLabel === "11:30 PM");
  const slot0000 = futureAvail.json.slotsMeta.find((s) => s.startLabel === "12:00 AM");
  const slot0100 = futureAvail.json.slotsMeta.find((s) => s.startLabel === "01:00 AM");

  const offlineRes = await req("/api/admin/bookings/offline", {
    method: "POST",
    headers: { Cookie: staffCookie },
    body: JSON.stringify({
      source: "OFFLINE",
      turfId: turfB.id,
      scope: "GROUND",
      groundId: groundB1.id,
      businessDate: futureDate,
      startAt: slot2330.startAtIso,
      endAt: slot0100.startAtIso, // 23:30 -> 01:00 next morning
      customerName: "Night Owls XI",
      customerPhone: "+919900001122",
      paymentMethod: "CASH",
      paymentStatus: "PAID",
    }),
  });
  assert(offlineRes.status === 201, `offline booking failed: ${offlineRes.status} ${offlineRes.text}`);

  // Player attempts overlapping 00:00–01:00 booking
  const conflictRes = await req("/api/bookings", {
    method: "POST",
    headers: { Cookie: userCookie },
    body: JSON.stringify({
      turfId: turfB.id,
      scope: "GROUND",
      groundId: groundB1.id,
      businessDate: futureDate,
      startAt: slot0000.startAtIso,
      endAt: slot0100.startAtIso,
      paymentMethod: "PAY_AT_TURF",
    }),
  });
  assert(conflictRes.status === 409, `expected 409 conflict, got ${conflictRes.status} ${conflictRes.text}`);
  console.log("  [PASS] Cross-midnight offline booking blocks overlapping player booking (409)");

  // Clean up test booking so local DB stays tidy
  await req(`/api/admin/bookings/${offlineRes.json.booking.id}/status`, {
    method: "PATCH",
    headers: { Cookie: staffCookie },
    body: JSON.stringify({ action: "CANCEL", reason: "Smoke test cleanup" }),
  });

  // 10. SUPER_ADMIN access check
  const adminLogin = await req("/api/admin/auth/login", {
    method: "POST",
    body: JSON.stringify({
      email: "admin@greenpitch.in",
      password: "Admin@GreenPitch2026!",
    }),
  });
  assert(adminLogin.status === 200, "super admin login failed");
  const adminPricing = await req("/api/admin/pricing", { headers: { Cookie: adminLogin.cookies } });
  assert(adminPricing.status === 200, "super admin pricing failed");
  const auditRes = await req("/api/admin/audit-logs", { headers: { Cookie: adminLogin.cookies } });
  assert(auditRes.status === 200 && auditRes.json.logs.length > 0, "audit logs missing");
  console.log(`  [PASS] Super Admin access verified (${auditRes.json.logs.length} audit log entries)`);

  console.log("\nAll E2E smoke & security assertions PASSED!");
}

main().catch((err) => {
  console.error("\nSMOKE TEST FAILED:", err);
  process.exit(1);
});
