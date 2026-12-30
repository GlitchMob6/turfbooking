import crypto from "node:crypto";
import type { AppDb } from "@/db";
import { env } from "@/lib/env";
import { markReservationFeeCaptured } from "@/lib/marketplace/booking-lifecycle";

const CASHFREE_API_VERSION = "2023-08-01";
const MAX_WEBHOOK_SKEW_SECONDS = 300; // ±5 minutes replay protection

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
    mock: false,
  };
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
