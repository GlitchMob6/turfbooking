import crypto from "node:crypto";
import { env } from "./env";

export interface RazorpayOrderResult {
  id: string;
  amount: number;
  currency: "INR";
  receipt: string;
  mock: boolean;
}

export async function createRazorpayOrder(params: {
  amountPaise: number;
  receipt: string;
  notes?: Record<string, string>;
}): Promise<RazorpayOrderResult> {
  if (env.isRazorpayMock) {
    const mockId = `order_mock_${crypto.randomBytes(8).toString("hex")}`;
    return {
      id: mockId,
      amount: params.amountPaise,
      currency: "INR",
      receipt: params.receipt,
      mock: true,
    };
  }

  const auth = Buffer.from(
    `${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`
  ).toString("base64");

  const res = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount: params.amountPaise,
      currency: "INR",
      receipt: params.receipt,
      notes: params.notes || {},
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Razorpay order creation failed: ${res.status} ${errText}`);
  }

  const data = (await res.json()) as {
    id: string;
    amount: number;
    currency: "INR";
    receipt: string;
  };
  return { ...data, mock: false };
}

export function verifyRazorpayPaymentSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
}): boolean {
  if (env.isRazorpayMock && params.orderId.startsWith("order_mock_")) {
    return params.signature === `mock_sig_${params.orderId}_${params.paymentId}`;
  }
  if (!env.RAZORPAY_KEY_SECRET) return false;
  const expected = crypto
    .createHmac("sha256", env.RAZORPAY_KEY_SECRET)
    .update(`${params.orderId}|${params.paymentId}`)
    .digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(params.signature, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function verifyRazorpayWebhookSignature(
  rawBody: string,
  signatureHeader: string | null
): boolean {
  if (!signatureHeader || !env.RAZORPAY_WEBHOOK_SECRET) return false;
  const expected = crypto
    .createHmac("sha256", env.RAZORPAY_WEBHOOK_SECRET)
    .update(rawBody)
    .digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signatureHeader, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function issueRazorpayRefund(params: {
  paymentId: string;
  amountPaise: number;
  notes?: Record<string, string>;
}): Promise<{ id: string; status: string; amount: number; mock: boolean }> {
  if (env.isRazorpayMock || params.paymentId.startsWith("pay_mock_")) {
    return {
      id: `rfnd_mock_${crypto.randomBytes(6).toString("hex")}`,
      status: "processed",
      amount: params.amountPaise,
      mock: true,
    };
  }

  const auth = Buffer.from(
    `${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`
  ).toString("base64");

  const res = await fetch(
    `https://api.razorpay.com/v1/payments/${encodeURIComponent(params.paymentId)}/refund`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: params.amountPaise,
        notes: params.notes || {},
      }),
    }
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Razorpay refund failed: ${res.status} ${errText}`);
  }
  const data = (await res.json()) as { id: string; status: string; amount: number };
  return { ...data, mock: false };
}
