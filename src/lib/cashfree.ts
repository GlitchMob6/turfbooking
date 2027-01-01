import crypto from "node:crypto";
import { and, eq, isNull, lt, lte, or } from "drizzle-orm";
import type { AppDb } from "@/db";
import { refundAttempts } from "@/db/schema";
import { env } from "@/lib/env";
import { markReservationFeeCaptured } from "@/lib/marketplace/booking-lifecycle";

const CASHFREE_API_VERSION = "2023-08-01";
const MAX_WEBHOOK_SKEW_SECONDS = 300; // ±5 minutes replay protection
const MIN_CASHFREE_ORDER_EXPIRY_MS = 5 * 60_000; // Cashfree PG min: 5 min
const MAX_CASHFREE_ORDER_EXPIRY_MS = 30 * 24 * 60 * 60_000; // Cashfree PG max: 30 days

/**
 * Validates and formats an optional order_expiry_time for Cashfree PG 2023-08-01.
 * Returns an ISO 8601 UTC string only when the timestamp falls within [now+5m, now+30d];
 * otherwise returns undefined so Cashfree does not reject order creation with HTTP 400.
 */
export function resolveCashfreeOrderExpiryIso(
  expiry: Date | string | null | undefined,
  now: Date = new Date()
): string | undefined {
  if (!expiry) return undefined;
  const parsed = expiry instanceof Date ? expiry : new Date(expiry);
  if (Number.isNaN(parsed.getTime())) return undefined;
  const deltaMs = parsed.getTime() - now.getTime();
  if (deltaMs < MIN_CASHFREE_ORDER_EXPIRY_MS || deltaMs > MAX_CASHFREE_ORDER_EXPIRY_MS) {
    return undefined;
  }
  return parsed.toISOString();
}

function cashfreeBaseUrl(): string {
  return env.CASHFREE_ENV === "PRODUCTION"
    ? "https://api.cashfree.com/pg"
    : "https://sandbox.cashfree.com/pg";
}

export interface CashfreeOrderResult {
  cfOrderId: string;
  paymentSessionId: string;
  amountPaise: number;
  environment: "SANDBOX" | "PRODUCTION";
  mock: boolean;
}

/**
 * Creates a server-side Cashfree PG payment session for a reservation fee.
 * - Never sends secret keys to clients.
 * - Does NOT implement split settlement, escrow, or platform custody (pending verification).
 * - Mock mode is hard-disabled when NODE_ENV=production and CASHFREE_ENV=PRODUCTION.
 */
export async function createCashfreeOrder(params: {
  orderId: string;
  amountPaise: number;
  customerId: string;
  customerPhone: string;
  customerName?: string;
  returnUrl?: string;
  orderExpiryTime?: Date | string | null;
}): Promise<CashfreeOrderResult> {
  if (env.isCashfreeMock) {
    return {
      cfOrderId: `cf_mock_${params.orderId}`,
      paymentSessionId: `session_mock_${crypto.randomBytes(12).toString("hex")}`,
      amountPaise: params.amountPaise,
      environment: "SANDBOX",
      mock: true,
    };
  }

  const amountRupees = (params.amountPaise / 100).toFixed(2);
  const orderExpiryIso = resolveCashfreeOrderExpiryIso(params.orderExpiryTime);
  const res = await fetch(`${cashfreeBaseUrl()}/orders`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-version": CASHFREE_API_VERSION,
      "x-client-id": env.CASHFREE_APP_ID,
      "x-client-secret": env.CASHFREE_SECRET_KEY,
    },
    body: JSON.stringify({
      order_id: params.orderId,
      order_amount: Number(amountRupees),
      order_currency: "INR",
      customer_details: {
        customer_id: params.customerId,
        customer_phone: params.customerPhone.replace(/^\+91/, ""),
        customer_name: params.customerName || "Player",
      },
      ...(orderExpiryIso ? { order_expiry_time: orderExpiryIso } : {}),
      order_meta: params.returnUrl ? { return_url: params.returnUrl } : undefined,
    }),
  });

  if (!res.ok) {
    const bodyText = await res.text();
    throw new Error(`Cashfree order creation failed: ${res.status} ${bodyText}`);
  }

  const data = (await res.json()) as {
    cf_order_id?: string | number;
    order_id?: string;
    payment_session_id?: string;
  };
  if (!data.payment_session_id) {
    throw new Error("Cashfree response missing payment_session_id.");
  }

  return {
    cfOrderId: String(data.cf_order_id ?? data.order_id ?? params.orderId),
    paymentSessionId: data.payment_session_id,
    amountPaise: params.amountPaise,
    environment: env.CASHFREE_ENV,
    mock: false,
  };
}

/**
 * Reuses an existing ACTIVE Cashfree order session when available, or safely
 * creates a new one if the order does not yet exist (404). Never creates a
 * duplicate order for a different amount/currency.
 */
export async function getOrCreateCashfreeOrder(params: {
  orderId: string;
  amountPaise: number;
  customerId: string;
  customerPhone: string;
  customerName?: string;
  returnUrl?: string;
}): Promise<CashfreeOrderResult> {
  if (env.isCashfreeMock) {
    return createCashfreeOrder(params);
  }

  const res = await fetch(
    `${cashfreeBaseUrl()}/orders/${encodeURIComponent(params.orderId)}`,
    {
      method: "GET",
      headers: {
        "x-api-version": CASHFREE_API_VERSION,
        "x-client-id": env.CASHFREE_APP_ID,
        "x-client-secret": env.CASHFREE_SECRET_KEY,
      },
    }
  );

  if (res.status === 404) {
    return createCashfreeOrder(params);
  }

  if (!res.ok) {
    const bodyText = await res.text();
    throw new Error(`Cashfree order lookup failed: ${res.status} ${bodyText}`);
  }

  const data = (await res.json()) as {
    cf_order_id?: string | number;
    order_id?: string;
    order_status?: string;
    order_amount?: number;
    order_currency?: string;
    payment_session_id?: string;
  };

  if (data.order_status === "PAID") {
    throw new Error("CASHFREE_ORDER_ALREADY_PAID");
  }
  const existingPaise = Math.round(Number(data.order_amount ?? 0) * 100);
  const existingCurrency = String(data.order_currency ?? "").toUpperCase();
  if (existingCurrency !== "INR" || existingPaise !== params.amountPaise) {
    throw new Error("CASHFREE_ORDER_MISMATCH");
  }
  if (!data.payment_session_id || data.order_status !== "ACTIVE") {
    throw new Error("CASHFREE_ORDER_NOT_RESUMABLE");
  }

  return {
    cfOrderId: String(data.cf_order_id ?? data.order_id ?? params.orderId),
    paymentSessionId: data.payment_session_id,
    amountPaise: params.amountPaise,
    environment: env.CASHFREE_ENV,
    mock: false,
  };
}

/**
 * Verifies Cashfree webhook HMAC-SHA256 signature against timestamp + raw body.
 * Also guards against stale/replayed timestamps (±5 min window).
 */
export function verifyCashfreeWebhookSignature(params: {
  rawBody: string;
  timestampHeader: string | null;
  signatureHeader: string | null;
  secretOverride?: string;
  now?: Date;
}): boolean {
  const secret = params.secretOverride ?? env.CASHFREE_WEBHOOK_SECRET;
  if (!secret || !params.timestampHeader || !params.signatureHeader) {
    return false;
  }

  const tsNum = Number(params.timestampHeader);
  if (!Number.isFinite(tsNum)) return false;
  // Support both seconds and milliseconds timestamps
  const tsSeconds = tsNum > 1e12 ? Math.floor(tsNum / 1000) : tsNum;
  const nowSeconds = Math.floor((params.now ?? new Date()).getTime() / 1000);
  if (Math.abs(nowSeconds - tsSeconds) > MAX_WEBHOOK_SKEW_SECONDS) {
    return false;
  }

  const signedPayload = `${params.timestampHeader}${params.rawBody}`;
  const expectedBase64 = crypto
    .createHmac("sha256", secret)
    .update(signedPayload)
    .digest("base64");

  const a = Buffer.from(expectedBase64, "utf8");
  const b = Buffer.from(params.signatureHeader, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Issues an idempotent Cashfree refund (dev mock supported strictly in mock mode).
 */
export async function issueCashfreeRefund(params: {
  orderId: string;
  refundId: string;
  amountPaise: number;
  note?: string;
}): Promise<{ cfRefundId: string; status: string; mock: boolean }> {
  if (env.isCashfreeMock || params.orderId.startsWith("cf_mock_")) {
    return {
      cfRefundId: `rfnd_mock_${params.refundId}`,
      status: "PENDING",
      mock: true,
    };
  }

  const res = await fetch(
    `${cashfreeBaseUrl()}/orders/${encodeURIComponent(params.orderId)}/refunds`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-version": CASHFREE_API_VERSION,
        "x-client-id": env.CASHFREE_APP_ID,
        "x-client-secret": env.CASHFREE_SECRET_KEY,
      },
      body: JSON.stringify({
        refund_id: params.refundId,
        refund_amount: Number((params.amountPaise / 100).toFixed(2)),
        refund_note: params.note ?? "BookYourPlay reservation fee refund",
      }),
    }
  );

  if (!res.ok) {
    const bodyText = await res.text();
    throw new Error(`Cashfree refund failed: ${res.status} ${bodyText}`);
  }

  const data = (await res.json()) as {
    cf_refund_id?: string | number;
    refund_status?: string;
  };
  return {
    cfRefundId: String(data.cf_refund_id ?? params.refundId),
    status: data.refund_status ?? "PENDING",
    mock: false,
  };
}

/**
 * Checks Cashfree PG for a captured payment on the given order ID.
 * Used by POST /api/marketplace/bookings/[id]/verify-payment to reconcile
 * payments immediately after client checkout returns (alongside webhook).
 */
export async function fetchCashfreeOrderPaymentStatus(orderId: string): Promise<{
  paid: boolean;
  cfPaymentId?: string;
  paidAmountPaise?: number;
  currency?: string;
  mock: boolean;
}> {
  if (env.isCashfreeMock || orderId.startsWith("cf_mock_")) {
    return { paid: false, mock: true };
  }

  const res = await fetch(
    `${cashfreeBaseUrl()}/orders/${encodeURIComponent(orderId)}/payments`,
    {
      method: "GET",
      headers: {
        "x-api-version": CASHFREE_API_VERSION,
        "x-client-id": env.CASHFREE_APP_ID,
        "x-client-secret": env.CASHFREE_SECRET_KEY,
      },
    }
  );
  if (!res.ok) {
    return { paid: false, mock: false };
  }

  const paymentsList = (await res.json()) as Array<{
    cf_payment_id?: string | number;
    payment_status?: string;
    payment_amount?: number;
    payment_currency?: string;
  }>;
  if (!Array.isArray(paymentsList)) {
    return { paid: false, mock: false };
  }

  const success = paymentsList.find((p) => p.payment_status === "SUCCESS");
  if (!success || !success.cf_payment_id) {
    return { paid: false, mock: false };
  }

  return {
    paid: true,
    cfPaymentId: String(success.cf_payment_id),
    paidAmountPaise: Math.round(Number(success.payment_amount ?? 0) * 100),
    currency: String(success.payment_currency ?? "").toUpperCase(),
    mock: false,
  };
}

export function buildDeterministicRefundId(
  bookingId: string,
  reasonCode: string
): string {
  const safeReason = reasonCode
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 16) || "refund";
  return `rfnd_${bookingId.replace(/-/g, "").slice(0, 16)}_${safeReason}`;
}

/**
 * Idempotently queues a persistent refund attempt (never duplicates on retries).
 */
export async function ensureRefundAttempt(
  db: AppDb,
  params: {
    bookingId: string;
    orderId: string;
    amountPaise: number;
    reasonCode: string;
    reason: string;
    ledgerEntryId?: string | null;
    now?: Date;
  }
): Promise<{ refundId: string; created: boolean }> {
  const now = params.now ?? new Date();
  const refundId = buildDeterministicRefundId(params.bookingId, params.reasonCode);
  const inserted = await db
    .insert(refundAttempts)
    .values({
      refundId,
      bookingId: params.bookingId,
      ledgerEntryId: params.ledgerEntryId ?? null,
      orderId: params.orderId,
      amountPaise: params.amountPaise,
      currency: "INR",
      reason: params.reason.slice(0, 240),
      status: "PENDING",
      attempts: 0,
      nextRetryAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({ target: refundAttempts.refundId })
    .returning({ id: refundAttempts.id });
  return { refundId, created: inserted.length > 0 };
}

/**
 * Processes due refund attempts with exponential retry backoff.
 * Failures remain observable in refund_attempts for Super Admin reconciliation.
 */
export async function processPendingRefundAttempts(
  db: AppDb,
  now: Date = new Date(),
  limit = 20
): Promise<{ processed: number; succeeded: number; failed: number }> {
  const due = await db
    .select()
    .from(refundAttempts)
    .where(
      and(
        or(
          eq(refundAttempts.status, "PENDING"),
          eq(refundAttempts.status, "FAILED")
        ),
        lt(refundAttempts.attempts, 5),
        or(
          isNull(refundAttempts.nextRetryAt),
          lte(refundAttempts.nextRetryAt, now)
        )
      )
    )
    .limit(limit);

  let succeeded = 0;
  let failed = 0;
  for (const row of due) {
    const nextAttempt = row.attempts + 1;
    try {
      const res = await issueCashfreeRefund({
        orderId: row.orderId ?? "",
        refundId: row.refundId,
        amountPaise: row.amountPaise,
        note: row.reason,
      });
      const nextStatus =
        res.status === "SUCCESS"
          ? "SUCCEEDED"
          : res.status === "FAILED" || res.status === "CANCELLED"
            ? "FAILED"
            : "PROCESSING";
      await db
        .update(refundAttempts)
        .set({
          cfRefundId: res.cfRefundId,
          status: nextStatus,
          attempts: nextAttempt,
          lastError: null,
          lastCheckedAt: now,
          nextRetryAt:
            nextStatus === "FAILED"
              ? new Date(now.getTime() + 5 * 60_000 * Math.pow(2, nextAttempt))
              : null,
          updatedAt: now,
        })
        .where(eq(refundAttempts.id, row.id));
      succeeded += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message.slice(0, 240) : "Refund error";
      await db
        .update(refundAttempts)
        .set({
          status: "FAILED",
          attempts: nextAttempt,
          lastError: msg,
          lastCheckedAt: now,
          nextRetryAt: new Date(
            now.getTime() + 5 * 60_000 * Math.pow(2, nextAttempt)
          ),
          updatedAt: now,
        })
        .where(eq(refundAttempts.id, row.id));
      failed += 1;
    }
  }

  return { processed: due.length, succeeded, failed };
}

/**
 * Authoritative Cashfree webhook reconciliation entry point.
 * CRITICAL INVARIANT: Payment capture NEVER auto-approves a booking.
 * - Valid PENDING_PAYMENT -> moves to PENDING_APPROVAL.
 * - Late/post-expiry capture -> marks REFUND_PENDING 100% (never confirms!).
 */
export async function reconcileCashfreePaymentCaptured(
  db: AppDb,
  params: {
    bookingId: string;
    paidAmountPaise: number;
    cfPaymentId: string;
    now?: Date;
  }
) {
  return markReservationFeeCaptured(db, {
    bookingId: params.bookingId,
    paidAmountPaise: params.paidAmountPaise,
    paymentReferenceId: params.cfPaymentId,
    now: params.now,
  });
}
