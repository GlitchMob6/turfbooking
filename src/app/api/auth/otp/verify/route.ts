import { NextResponse } from "next/server";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { otpChallenges, users } from "@/db/schema";
import { otpVerifySchema } from "@/lib/validation";
import { hashOtpCode, safeEqualHex } from "@/lib/crypto";
import { createUserSession, setUserSessionCookie } from "@/lib/auth";
import { issueMobileTokenPair } from "@/lib/marketplace/jwt";
import { checkRateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/utils";
import { APP_CONFIG } from "@/lib/config";
import { AppError, assertSameOrigin, jsonError } from "@/lib/http";

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const body = otpVerifySchema.parse(await req.json());
    const ip = getClientIp(req);

    const rl = await checkRateLimit(`otp-verify:${ip}:${body.phone}`, 15, 900);
    if (!rl.allowed) {
      throw new AppError("Too many failed attempts. Request a new OTP.", 429, "RATE_LIMITED");
    }

    const db = await getDb();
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
      throw new AppError("OTP expired or not found. Request a new code.", 400, "OTP_EXPIRED");
    }

    if (challenge.attempts >= APP_CONFIG.otpMaxAttempts) {
      throw new AppError(
        "Maximum OTP attempts reached. Please request a new code.",
        429,
        "OTP_LOCKED"
      );
    }

    const candidateHash = hashOtpCode(body.phone, body.code);
    const matched = safeEqualHex(challenge.codeHash, candidateHash);

    if (!matched) {
      await db
        .update(otpChallenges)
        .set({ attempts: sql`${otpChallenges.attempts} + 1` })
        .where(eq(otpChallenges.id, challenge.id));
      throw new AppError("Invalid OTP code. Please try again.", 400, "OTP_INVALID");
    }

    await db
      .update(otpChallenges)
      .set({ consumedAt: now })
      .where(eq(otpChallenges.id, challenge.id));

    let [user] = await db
      .select()
      .from(users)
      .where(eq(users.phoneE164, body.phone));

    if (!user) {
      [user] = await db
        .insert(users)
        .values({ phoneE164: body.phone })
        .returning();
    }

    if (!user || user.isBlocked) {
      throw new AppError(
        "This mobile number is suspended. Contact turf support.",
        403,
        "USER_BLOCKED"
      );
    }

    // Optional Bearer JWT mode for Flutter Android app (preserves web cookies untouched)
    const authMode = req.headers.get("x-auth-mode")?.toLowerCase();
    if (authMode === "bearer") {
      const tokens = await issueMobileTokenPair(db, {
        subjectId: user.id,
        role: "CUSTOMER",
        deviceName: req.headers.get("x-device-name") ?? undefined,
        ip,
        userAgent: req.headers.get("user-agent") ?? undefined,
        now,
      });

      return NextResponse.json({
        ...tokens,
        needsUsername: !user.username,
        user: {
          id: user.id,
          role: "CUSTOMER",
          phoneE164: user.phoneE164,
          username: user.username,
          needsUsername: !user.username,
          warningCount: user.warningCount ?? 0,
          freeBookingRestricted: Boolean(
            user.freeBookingRestrictedUntil &&
              user.freeBookingRestrictedUntil.getTime() > now.getTime()
          ),
        },
      });
    }

    const session = await createUserSession(user.id, {
      ip,
      userAgent: req.headers.get("user-agent") ?? undefined,
    });
    await setUserSessionCookie(session.token, session.expiresAt);

    return NextResponse.json({
      user: {
        id: user.id,
        phoneE164: user.phoneE164,
        username: user.username,
        needsUsername: !user.username,
      },
    });
  } catch (err) {
    return jsonError(err);
  }
}
