import { NextResponse } from "next/server";
import { and, desc, eq, gt } from "drizzle-orm";
import { getDb } from "@/db";
import { otpChallenges } from "@/db/schema";
import { otpRequestSchema } from "@/lib/validation";
import { generateOtpCode, hashOtpCode } from "@/lib/crypto";
import { sendOtpSms } from "@/lib/sms";
import { checkRateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/utils";
import { APP_CONFIG } from "@/lib/config";
import { getDemoOtpForPhone } from "@/lib/env";
import { AppError, jsonError } from "@/lib/http";
import { requireCustomerAuth } from "@/lib/marketplace/auth-guard";

export async function POST(req: Request) {
  try {
    const db = await getDb();
    // OTP is strictly for verifying/linking a mobile number on an authenticated Google account.
    // Auth layer enforces Same-Origin CSRF strictly for cookie-authenticated mutations.
    await requireCustomerAuth(req, db);
    const body = otpRequestSchema.parse(await req.json());
    const ip = getClientIp(req);

    // Rate limits per IP and per phone number
    const ipLimit = await checkRateLimit(`otp:ip:${ip}`, 20, 3600);
    if (!ipLimit.allowed) {
      throw new AppError(
        "Too many OTP requests from this network. Try again later.",
        429,
        "RATE_LIMITED"
      );
    }

    const phoneLimit = await checkRateLimit(`otp:phone:${body.phone}`, 6, 3600);
    if (!phoneLimit.allowed) {
      throw new AppError(
        "Too many OTP requests for this mobile number. Please wait before retrying.",
        429,
        "RATE_LIMITED"
      );
    }

    const cooldownSince = new Date(
      Date.now() - APP_CONFIG.otpResendCooldownSeconds * 1000
    );

    const [recent] = await db
      .select({ id: otpChallenges.id, createdAt: otpChallenges.createdAt })
      .from(otpChallenges)
      .where(
        and(
          eq(otpChallenges.phoneE164, body.phone),
          gt(otpChallenges.createdAt, cooldownSince)
        )
      )
      .orderBy(desc(otpChallenges.createdAt))
      .limit(1);

    if (recent) {
      const waitSec = Math.max(
        1,
        APP_CONFIG.otpResendCooldownSeconds -
          Math.floor((Date.now() - recent.createdAt.getTime()) / 1000)
      );
      throw new AppError(
        `Please wait ${waitSec}s before requesting another OTP.`,
        429,
        "OTP_COOLDOWN"
      );
    }

    const demoCode = getDemoOtpForPhone(body.phone);
    const code = demoCode ?? generateOtpCode();
    const codeHash = hashOtpCode(body.phone, code);
    const expiresAt = new Date(Date.now() + APP_CONFIG.otpTtlMinutes * 60 * 1000);

    await db.insert(otpChallenges).values({
      phoneE164: body.phone,
      codeHash,
      expiresAt,
    });

    const smsResult = demoCode
      ? { delivered: true, provider: "mock" as const }
      : await sendOtpSms(body.phone, code);

    return NextResponse.json({
      ok: true,
      phone: body.phone,
      expiresInSeconds: APP_CONFIG.otpTtlMinutes * 60,
      resendAfterSeconds: APP_CONFIG.otpResendCooldownSeconds,
      provider: smsResult.provider,
      ...(smsResult.devCode ? { devOtp: smsResult.devCode } : {}),
    });
  } catch (err) {
    return jsonError(err);
  }
}
