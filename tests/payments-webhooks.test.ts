import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { eq, and } from "drizzle-orm";

process.env.PGLITE_DATA_DIR = "memory://";
process.env.DATABASE_URL = "";
process.env.CASHFREE_WEBHOOK_SECRET = "test-cashfree-webhook-secret-2026-xyz";

import { getDbRuntime, resetDbRuntimeForTests } from "@/db";
import {
  adminUsers,
  deviceTokens,
  financialLedger,
  marketplaceBookings,
  notificationLogs,
  refundAttempts,
  users,
  webhookEvents,
} from "@/db/schema";
import {
  buildDeterministicRefundId,
  createCashfreeOrder,
  resolveCashfreeOrderExpiryIso,
} from "@/lib/cashfree";
import { createPendingBookingWithAllocations } from "@/lib/marketplace/allocation";
import { dispatchNotificationToSubject } from "@/lib/marketplace/notifications";
import {
  createOwnerAccount,
  createVenuePackage,
  createVenueResource,
  registerVenue,
  seedMarketplaceDefaults,
} from "@/lib/marketplace/venue-service";
import { POST as cashfreeWebhookPost } from "@/app/api/webhooks/cashfree/route";

function signCashfreePayload(body: object, secret: string, tsSeconds?: number): Request {
  const rawBody = JSON.stringify(body);
  const ts = String(tsSeconds ?? Math.floor(Date.now() / 1000));
  const sig = crypto
    .createHmac("sha256", secret)
    .update(`${ts}${rawBody}`)
    .digest("base64");
  return new Request("https://bookyourplay.test/api/webhooks/cashfree", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-webhook-timestamp": ts,
      "x-webhook-signature": sig,
    },
    body: rawBody,
  });
}

describe("Phase 7 & 8 — Cashfree PG 2023-08-01 webhooks, refunds & notification dedupe", () => {
  const secret = process.env.CASHFREE_WEBHOOK_SECRET!;
  let venueId = "";
  let pkgId = "";
  let customerId = "";

  beforeAll(async () => {
    const { db } = await getDbRuntime();
    const { cricketSportId } = await seedMarketplaceDefaults(db);

    const [sa] = await db
      .insert(adminUsers)
      .values({
        email: "sa.wh@byp.test",
        name: "SA WH",
        role: "SUPER_ADMIN",
        passwordHash: "scrypt:test:hash",
      })
      .returning();
    const [oa] = await db
      .insert(adminUsers)
      .values({
        email: "oa.wh@byp.test",
        name: "OA WH",
        role: "OWNER",
        passwordHash: "scrypt:test:hash",
      })
      .returning();
    const owner = await createOwnerAccount(
      db,
      { id: sa!.id, role: "SUPER_ADMIN" },
      { adminUserId: oa!.id, businessName: "WH Arena" }
    );
    const venue = await registerVenue(
      db,
      { id: sa!.id, role: "SUPER_ADMIN" },
      { ownerId: owner.id, slug: "wh-venue", name: "WH Venue", city: "Nashik" }
    );
    venueId = venue.id;
    const r = await createVenueResource(
      db,
      { id: oa!.id, role: "OWNER" },
      { venueId, sportId: cricketSportId, code: "G1", name: "Ground 1" }
    );
    pkgId = (
      await createVenuePackage(
        db,
        { id: oa!.id, role: "OWNER" },
        { venueId, code: "PKG-G1", name: "Ground 1", resourceIds: [r.id] }
      )
    ).id;
    const [c] = await db
      .insert(users)
      .values({ email: "c.wh@byp.test", phoneE164: "+919500000001", username: "Player WH" })
      .returning();
    customerId = c!.id;
  });

  afterAll(async () => {
    await resetDbRuntimeForTests();
  });

  async function seedPendingBooking(code: string, dayOffset: number, feePaise = 20000) {
    const { db } = await getDbRuntime();
    const startAt = new Date(`2027-03-${String(dayOffset).padStart(2, "0")}T10:00:00.000Z`);
    const endAt = new Date(`2027-03-${String(dayOffset).padStart(2, "0")}T11:00:00.000Z`);
    const created = await createPendingBookingWithAllocations(db, {
      bookingCode: code,
      venueId,
      packageId: pkgId,
      customerId,
      customerName: "Player WH",
      customerPhone: "+919500000001",
      venueTimezone: "Asia/Kolkata",
      businessDate: startAt.toISOString().slice(0, 10),
      startAt,
      endAt,
      totalPaise: 100000,
    });
    await db
      .update(marketplaceBookings)
      .set({
        status: "PENDING_PAYMENT",
        reservationFeeMode: "MANDATORY",
        reservationFeeStatus: "PENDING",
        reservationFeePaise: feePaise,
        remainingDuePaise: 100000 - feePaise,
      })
      .where(eq(marketplaceBookings.id, created.bookingId));
    return created.bookingId;
  }

  it("rejects invalid webhook signatures with 401", async () => {
    const res = await cashfreeWebhookPost(
      new Request("https://bookyourplay.test/api/webhooks/cashfree", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-webhook-timestamp": String(Math.floor(Date.now() / 1000)),
          "x-webhook-signature": "invalid-sig",
        },
        body: JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK" }),
      })
    );
    expect(res.status).toBe(401);
  });

  it("deduplicates duplicate success webhooks, blocks stale failure, and never auto-approves", async () => {
    const { db } = await getDbRuntime();
    const code = "BYP-WH-001";
    const bookingId = await seedPendingBooking(code, 10, 20000);

    const successPayload = {
      type: "PAYMENT_SUCCESS_WEBHOOK",
      event_time: new Date().toISOString(),
      data: {
        order: { order_id: `${code}-FEE`, order_currency: "INR" },
        payment: {
          cf_payment_id: "cf_pay_1001",
          payment_status: "SUCCESS",
          payment_amount: 200,
          payment_currency: "INR",
        },
      },
    };

    const res1 = await cashfreeWebhookPost(signCashfreePayload(successPayload, secret));
    expect(res1.status).toBe(200);
    expect((await res1.json()).outcome).toBe("MOVED_TO_PENDING_APPROVAL");

    const [after1] = await db
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, bookingId));
    expect(after1!.status).toBe("PENDING_APPROVAL"); // NEVER APPROVED!
    expect(after1!.reservationFeeStatus).toBe("PAID");

    // Duplicate webhook retry -> deduplicated, zero duplicate ledger entries
    const res2 = await cashfreeWebhookPost(signCashfreePayload(successPayload, secret));
    expect(res2.status).toBe(200);
    expect((await res2.json()).deduplicated).toBe(true);

    const ledgerRows = await db
      .select()
      .from(financialLedger)
      .where(
        and(
          eq(financialLedger.bookingId, bookingId),
          eq(financialLedger.entryType, "RESERVATION_FEE_CAPTURED")
        )
      );
    expect(ledgerRows).toHaveLength(1);

    const [eventRow] = await db
      .select()
      .from(webhookEvents)
      .where(eq(webhookEvents.cfPaymentId, "cf_pay_1001"));
    expect(eventRow!.attemptCount).toBe(2);

    // Out-of-order stale PAYMENT_FAILED_WEBHOOK must NOT downgrade PAID or PENDING_APPROVAL
    const staleFail = {
      type: "PAYMENT_FAILED_WEBHOOK",
      event_time: new Date().toISOString(),
      data: {
        order: { order_id: `${code}-FEE`, order_currency: "INR" },
        payment: {
          cf_payment_id: "cf_pay_1000_old",
          payment_status: "FAILED",
          payment_amount: 200,
          payment_currency: "INR",
        },
      },
    };
    const res3 = await cashfreeWebhookPost(signCashfreePayload(staleFail, secret));
    expect(res3.status).toBe(200);
    expect((await res3.json()).outcome).toBe("STALE_FAILURE_IGNORED");

    const [afterStale] = await db
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, bookingId));
    expect(afterStale!.status).toBe("PENDING_APPROVAL");
    expect(afterStale!.reservationFeeStatus).toBe("PAID");
  });

  it("blocks currency mismatch and amount mismatch without confirming booking", async () => {
    const { db } = await getDbRuntime();
    const code = "BYP-WH-MIS";
    const bookingId = await seedPendingBooking(code, 11, 20000);

    const usdPayload = {
      type: "PAYMENT_SUCCESS_WEBHOOK",
      data: {
        order: { order_id: `${code}-FEE`, order_currency: "USD" },
        payment: {
          cf_payment_id: "cf_pay_usd",
          payment_status: "SUCCESS",
          payment_amount: 200,
          payment_currency: "USD",
        },
      },
    };
    const usdRes = await cashfreeWebhookPost(signCashfreePayload(usdPayload, secret));
    expect((await usdRes.json()).outcome).toBe("CURRENCY_MISMATCH");

    const badAmtPayload = {
      type: "PAYMENT_SUCCESS_WEBHOOK",
      data: {
        order: { order_id: `${code}-FEE`, order_currency: "INR" },
        payment: {
          cf_payment_id: "cf_pay_amt",
          payment_status: "SUCCESS",
          payment_amount: 100, // expected 200!
          payment_currency: "INR",
        },
      },
    };
    const amtRes = await cashfreeWebhookPost(signCashfreePayload(badAmtPayload, secret));
    expect((await amtRes.json()).outcome).toBe("AMOUNT_MISMATCH");

    const [stillPending] = await db
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, bookingId));
    expect(stillPending!.status).toBe("PENDING_PAYMENT");
  });

  it("handles late capture -> REFUND_PENDING + refund_attempts, then REFUND_STATUS_WEBHOOK -> REFUNDED", async () => {
    const { db } = await getDbRuntime();
    const code = "BYP-WH-LATE";
    const bookingId = await seedPendingBooking(code, 12, 20000);
    await db
      .update(marketplaceBookings)
      .set({ status: "PAYMENT_FAILED" })
      .where(eq(marketplaceBookings.id, bookingId));

    const lateSuccess = {
      type: "PAYMENT_SUCCESS_WEBHOOK",
      data: {
        order: { order_id: `${code}-FEE`, order_currency: "INR" },
        payment: {
          cf_payment_id: "cf_pay_late_1",
          payment_status: "SUCCESS",
          payment_amount: 200,
          payment_currency: "INR",
        },
      },
    };
    const res = await cashfreeWebhookPost(signCashfreePayload(lateSuccess, secret));
    expect((await res.json()).outcome).toBe("LATE_CAPTURE_REFUND_PENDING");

    const expectedRefundId = buildDeterministicRefundId(bookingId, "late_capture");
    const [attempt] = await db
      .select()
      .from(refundAttempts)
      .where(eq(refundAttempts.refundId, expectedRefundId));
    expect(attempt).toBeDefined();
    expect(attempt!.status).toBe("PENDING");

    const refundWebhook = {
      type: "REFUND_STATUS_WEBHOOK",
      data: {
        refund: {
          order_id: `${code}-FEE`,
          refund_id: expectedRefundId,
          cf_refund_id: "cf_rfnd_999",
          refund_amount: 200,
          refund_currency: "INR",
          refund_status: "SUCCESS",
        },
      },
    };
    const rRes = await cashfreeWebhookPost(signCashfreePayload(refundWebhook, secret));
    expect((await rRes.json()).outcome).toBe("REFUND_UPDATED");

    const [bAfter] = await db
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, bookingId));
    expect(bAfter!.status).toBe("PAYMENT_FAILED"); // NEVER reactivated
    expect(bAfter!.reservationFeeStatus).toBe("REFUNDED");
  });

  it("deduplicates notification dispatches via notification_logs", async () => {
    const { db } = await getDbRuntime();
    await db.insert(deviceTokens).values({
      subjectType: "USER",
      subjectId: customerId,
      fcmToken: "test-fcm-token-dedupe-1234567890",
      platform: "android",
    });

    const first = await dispatchNotificationToSubject(db, {
      subjectType: "USER",
      subjectId: customerId,
      dedupeKey: "ATTENDANCE_REMINDER_30M:test-booking-1",
      payload: {
        type: "ATTENDANCE_REMINDER_30M",
        title: "Confirm attendance",
        body: "Please confirm.",
        route: "/bookings",
      },
    });
    expect(first.delivered).toBe(1);
    expect(first.deduplicated).toBeUndefined();

    const retry = await dispatchNotificationToSubject(db, {
      subjectType: "USER",
      subjectId: customerId,
      dedupeKey: "ATTENDANCE_REMINDER_30M:test-booking-1",
      payload: {
        type: "ATTENDANCE_REMINDER_30M",
        title: "Confirm attendance",
        body: "Please confirm.",
        route: "/bookings",
      },
    });
    expect(retry.delivered).toBe(0);
    expect(retry.deduplicated).toBe(true);

    const rows = await db
      .select()
      .from(notificationLogs)
      .where(eq(notificationLogs.dedupeKey, "ATTENDANCE_REMINDER_30M:test-booking-1"));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("SENT");
  });

  it("validates Cashfree PG 2023-08-01 order_expiry_time bounds and sends ISO value only when safe", async () => {
    const now = new Date("2027-01-15T10:00:00.000Z");
    const in10Min = new Date(now.getTime() + 10 * 60_000);
    const in4Min = new Date(now.getTime() + 4 * 60_000);
    const in31Days = new Date(now.getTime() + 31 * 24 * 60 * 60_000);

    expect(resolveCashfreeOrderExpiryIso(in10Min, now)).toBe(
      in10Min.toISOString()
    );
    expect(resolveCashfreeOrderExpiryIso(in4Min, now)).toBeUndefined();
    expect(resolveCashfreeOrderExpiryIso(in31Days, now)).toBeUndefined();
    expect(resolveCashfreeOrderExpiryIso("not-a-date", now)).toBeUndefined();
    expect(resolveCashfreeOrderExpiryIso(null, now)).toBeUndefined();

    // Verify createCashfreeOrder payload includes order_expiry_time when >=5m ahead
    // and omits it when <5m ahead (non-mock mode with stubbed fetch).
    const origFetch = globalThis.fetch;
    const origAppId = process.env.CASHFREE_APP_ID;
    const origSecret = process.env.CASHFREE_SECRET_KEY;
    const origMock = process.env.CASHFREE_MOCK_MODE;
    const sentBodies: Array<Record<string, unknown>> = [];

    process.env.CASHFREE_APP_ID = "test_app_id";
    process.env.CASHFREE_SECRET_KEY = "test_secret_key";
    process.env.CASHFREE_MOCK_MODE = "false";
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      sentBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          cf_order_id: 12345,
          order_id: "BYP-TEST-FEE",
          payment_session_id: "session_test_123",
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch;

    try {
      const validExpiry = new Date(Date.now() + 10 * 60_000);
      await createCashfreeOrder({
        orderId: "BYP-EXP-1-FEE",
        amountPaise: 20000,
        customerId: "cust_1",
        customerPhone: "+919876543210",
        orderExpiryTime: validExpiry,
      });
      expect(sentBodies[0]!.order_expiry_time).toBe(validExpiry.toISOString());

      const tooSoonExpiry = new Date(Date.now() + 2 * 60_000);
      await createCashfreeOrder({
        orderId: "BYP-EXP-2-FEE",
        amountPaise: 20000,
        customerId: "cust_1",
        customerPhone: "+919876543210",
        orderExpiryTime: tooSoonExpiry,
      });
      expect(sentBodies[1]).not.toHaveProperty("order_expiry_time");
    } finally {
      globalThis.fetch = origFetch;
      if (origAppId === undefined) delete process.env.CASHFREE_APP_ID;
      else process.env.CASHFREE_APP_ID = origAppId;
      if (origSecret === undefined) delete process.env.CASHFREE_SECRET_KEY;
      else process.env.CASHFREE_SECRET_KEY = origSecret;
      if (origMock === undefined) delete process.env.CASHFREE_MOCK_MODE;
      else process.env.CASHFREE_MOCK_MODE = origMock;
    }
  });
});
