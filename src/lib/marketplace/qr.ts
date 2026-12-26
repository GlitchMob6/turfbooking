import crypto from "node:crypto";
import { getQrSigningSecret } from "@/lib/env";

const QR_PREFIX = "BYT1";
const QR_REGEX = /^BYT1:([A-Z0-9-]{4,32}):([A-Za-z0-9_-]{12})$/;
const CODE_REGEX = /^[A-Z0-9-]{4,32}$/;

function computeSig12(bookingCode: string): string {
  return crypto
    .createHmac("sha256", getQrSigningSecret())
    .update(bookingCode)
    .digest("base64url")
    .slice(0, 12);
}

/**
 * Generates compact, zero-PII HMAC-signed QR payload: BYT1:<bookingCode>:<sig12>
 */
export function signBookingQrPayload(bookingCode: string): string {
  const normalized = bookingCode.trim().toUpperCase();
  if (!CODE_REGEX.test(normalized)) {
    throw new Error("Invalid booking code format for QR signing.");
  }
  return `${QR_PREFIX}:${normalized}:${computeSig12(normalized)}`;
}

/**
 * Strictly validates scanned QR payload format and HMAC signature (timing-safe).
 * Never treats scanned content as a URL or executable directive.
 */
export function parseAndVerifyQrPayload(
  rawPayload: string
): { valid: true; bookingCode: string } | { valid: false; reason: string } {
  const trimmed = rawPayload.trim();
  const match = QR_REGEX.exec(trimmed);
  if (!match) {
    return { valid: false, reason: "Unrecognized QR format." };
  }
  const bookingCode = match[1]!;
  const providedSig = match[2]!;
  const expectedSig = computeSig12(bookingCode);

  const a = Buffer.from(expectedSig, "utf8");
  const b = Buffer.from(providedSig, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: "Invalid or tampered QR signature." };
  }
  return { valid: true, bookingCode };
}
