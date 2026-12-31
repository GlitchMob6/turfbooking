import { NextResponse } from "next/server";
import { and, desc, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { otpChallenges, users } from "@/db/schema";
import { APP_CONFIG } from "@/lib/config";
import { hashOtpCode, safeEqualHex } from "@/lib/crypto";
import { AppError, jsonError } from "@/lib/http";
import { requireCustomerAuth } from "@/lib/marketplace/auth-guard";
import { checkRateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/utils";
import { otpVerifySchema } from "@/lib/validation";

/**
 * Links an OTP-verified Indian mobile number to the authenticated customer account.
 * Needed for Google-only customers before submitting bookings / Cashfree UPI orders.
 */
export async function POST(req: Request) {
  try {
    const db = await getDb();
    // Auth layer enforces Same-Origin CSRF strictly for cookie-authenticated mutations.
    const auth = await requireCustomerAuth(req, db);
    const body = otpVerifySchema.parse(await req.json());
    const ip = getClientIp(req);

    const rl = await checkRateLimit(`phone-link:${ip}:${body.phone}`, 15, 900);
    if (!rl.allowed) {
      throw new AppError(
        "Too many failed attempts. Request a new OTP.",
        429,
        "RATE_LIMITED"
      );
    }

    const now = new Date();
    const [challenge] = await db
      .select()
      .from(otpChallenges)
      .where(
        and(
          eq(otpChallenges.phoneE164, body.phone),
          isNull(otpChallenges.consumedAt),
          gt(otpChallenges.expiresAt, now)
        )
      )
      .orderBy(desc(otpChallenges.createdAt))
      .limit(1);

    if (!challenge) {
      throw new AppError(
        "OTP expired or not found. Request a new code.",
        400,
        "OTP_EXPIRED"
      );
    }

    if (challenge.attempts >= APP_CONFIG.otpMaxAttempts) {
      throw new AppError(
        "Maximum OTP attempts reached. Please request a new code.",
        429,
        "OTP_LOCKED"
      );
    }

    const candidateHash = hashOtpCode(body.phone, body.code);
    if (!safeEqualHex(challenge.codeHash, candidateHash)) {
      await db
        .update(otpChallenges)
        .set({ attempts: sql`${otpChallenges.attempts} + 1` })
        .where(eq(otpChallenges.id, challenge.id));
      throw new AppError("Invalid OTP code. Please try again.", 400, "OTP_INVALID");
    }

    // Refuse silently hijacking another account's mobile number
    const [phoneOwner] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.phoneE164, body.phone), ne(users.id, auth.id)));
    if (phoneOwner) {
      throw new AppError(
        "This mobile number is already linked to another BookYourPlay account. Sign in with that Google account or contact support.",
        409,
        "PHONE_ALREADY_IN_USE"
      );
    }

    const [current] = await db
      .select()
      .from(users)
      .where(eq(users.id, auth.id));
    if (!current || current.isBlocked || current.deletedAt) {
      throw new AppError("Account unavailable.", 401, "SESSION_REVOKED");
    }

    await db
      .update(otpChallenges)
      .set({ consumedAt: now })
      .where(eq(otpChallenges.id, challenge.id));

    const nextProvider =
      current.authProvider === "GOOGLE" ? "BOTH" : current.authProvider;

    const [updated] = await db
      .update(users)
      .set({
        phoneE164: body.phone,
        authProvider: nextProvider,
        updatedAt: now,
      })
      .where(eq(users.id, auth.id))
      .returning();

    return NextResponse.json({
      user: {
        id: updated!.id,
        role: "CUSTOMER",
        phoneE164: updated!.phoneE164,
        email: updated!.email,
        avatarUrl: updated!.avatarUrl,
        authProvider: updated!.authProvider,
        username: updated!.username,
        needsUsername: !updated!.username,
        needsPhone: !updated!.phoneE164,
      },
    });
  } catch (err) {
    return jsonError(err);
  }
}
