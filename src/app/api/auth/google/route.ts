import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { createUserSession, setUserSessionCookie } from "@/lib/auth";
import {
  sanitizeGoogleDisplayName,
  verifyGoogleIdToken,
} from "@/lib/google-auth";
import { AppError, assertSameOrigin, jsonError } from "@/lib/http";
import { issueMobileTokenPair } from "@/lib/marketplace/jwt";
import { checkRateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/utils";

const googleAuthSchema = z.object({
  idToken: z.string().min(20).max(4096),
  deviceName: z.string().trim().max(120).optional(),
});

/**
 * Customer-only Google Sign-In endpoint.
 * - Staff, Managers, Owners, and Super Admins MUST use credential login.
 * - Supports both HttpOnly cookie sessions (Web) and Bearer JWT + rotating refresh (Android).
 */
export async function POST(req: Request) {
  try {
    const requestedAuthMode = req.headers.get("x-auth-mode")?.toLowerCase();
    // Cookie login always requires strict Same-Origin CSRF verification.
    // Non-cookie mobile bearer login only skips missing-Origin (still blocks mismatched Origin).
    if (requestedAuthMode !== "bearer" || req.headers.get("origin")) {
      assertSameOrigin(req);
    }
    const ip = getClientIp(req);

    const rl = await checkRateLimit(`google-auth:${ip}`, 30, 900);
    if (!rl.allowed) {
      throw new AppError(
        "Too many sign-in attempts. Please wait a few minutes and try again.",
        429,
        "RATE_LIMITED"
      );
    }

    const body = googleAuthSchema.parse(await req.json());
    const identity = await verifyGoogleIdToken(body.idToken);
    const db = await getDb();
    const now = new Date();

    const user = await db.transaction(async (tx) => {
      // 1) Exact match by Google subject ID
      let [existing] = await tx
        .select()
        .from(users)
        .where(eq(users.googleSub, identity.sub));

      // 2) Safe link by verified Google email (never by unverified phone claims)
      if (!existing) {
        [existing] = await tx
          .select()
          .from(users)
          .where(eq(users.email, identity.email));

        if (existing && !existing.deletedAt) {
          const nextProvider =
            existing.authProvider === "PHONE_OTP" ? "BOTH" : existing.authProvider;
          const [linked] = await tx
            .update(users)
            .set({
              googleSub: identity.sub,
              email: identity.email,
              avatarUrl: existing.avatarUrl ?? identity.picture,
              username:
                existing.username ?? sanitizeGoogleDisplayName(identity.name),
              authProvider: nextProvider,
              updatedAt: now,
            })
            .where(eq(users.id, existing.id))
            .returning();
          existing = linked;
        }
      } else if (!existing.deletedAt) {
        const [refreshed] = await tx
          .update(users)
          .set({
            email: identity.email,
            avatarUrl: identity.picture ?? existing.avatarUrl,
            updatedAt: now,
          })
          .where(eq(users.id, existing.id))
          .returning();
        existing = refreshed;
      }

      if (existing) {
        if (existing.isBlocked || existing.deletedAt) {
          throw new AppError(
            "This account is suspended. Contact BookYourPlay support.",
            403,
            "USER_BLOCKED"
          );
        }
        return existing;
      }

      // 3) New Google customer (phoneE164 stays null until verified at booking time)
      const [created] = await tx
        .insert(users)
        .values({
          phoneE164: null,
          email: identity.email,
          googleSub: identity.sub,
          avatarUrl: identity.picture,
          authProvider: "GOOGLE",
          username: sanitizeGoogleDisplayName(identity.name),
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      return created!;
    });

    const userPayload = {
      id: user.id,
      role: "CUSTOMER" as const,
      phoneE164: user.phoneE164,
      email: user.email,
      avatarUrl: user.avatarUrl,
      authProvider: user.authProvider,
      username: user.username,
      needsUsername: !user.username,
      needsPhone: !user.phoneE164,
      warningCount: user.warningCount ?? 0,
      freeBookingRestricted: Boolean(
        user.freeBookingRestrictedUntil &&
          user.freeBookingRestrictedUntil.getTime() > now.getTime()
      ),
    };

    const authMode = req.headers.get("x-auth-mode")?.toLowerCase();
    if (authMode === "bearer") {
      const tokens = await issueMobileTokenPair(db, {
        subjectId: user.id,
        role: "CUSTOMER",
        deviceName: body.deviceName ?? req.headers.get("x-device-name") ?? undefined,
        ip,
        userAgent: req.headers.get("user-agent") ?? undefined,
        now,
      });

      return NextResponse.json({
        ...tokens,
        needsUsername: !user.username,
        needsPhone: !user.phoneE164,
        user: userPayload,
      });
    }

    const session = await createUserSession(user.id, {
      ip,
      userAgent: req.headers.get("user-agent") ?? undefined,
    });
    await setUserSessionCookie(session.token, session.expiresAt);

    return NextResponse.json({
      user: userPayload,
    });
  } catch (err) {
    return jsonError(err);
  }
}
