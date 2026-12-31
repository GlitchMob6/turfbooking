import { NextResponse } from "next/server";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { adminUsers } from "@/db/schema";
import { adminLoginSchema } from "@/lib/validation";
import { verifyPassword } from "@/lib/crypto";
import {
  createAdminSession,
  setAdminSessionCookie,
  verifyTotp,
} from "@/lib/admin-auth";
import { checkRateLimit } from "@/lib/rate-limit";
import { writeAuditLog } from "@/lib/audit";
import { getClientIp } from "@/lib/utils";
import { AppError, assertSameOrigin, jsonError } from "@/lib/http";

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const ip = getClientIp(req);
    const rl = await checkRateLimit(`admin-login:${ip}`, 15, 900, {
      failClosed: true,
    });
    if (!rl.allowed) {
      throw new AppError(
        rl.unavailable
          ? "Security rate limiter unavailable. Please retry shortly."
          : "Too many login attempts. Try again later.",
        rl.unavailable ? 503 : 429,
        rl.unavailable ? "RATE_LIMIT_UNAVAILABLE" : "RATE_LIMITED"
      );
    }

    const body = adminLoginSchema.parse(await req.json());
    const db = await getDb();

    const [admin] = await db
      .select()
      .from(adminUsers)
      .where(eq(adminUsers.email, body.email));

    if (!admin || !admin.isActive) {
      throw new AppError("Invalid email or password.", 401, "INVALID_CREDENTIALS");
    }

    if (admin.lockedUntil && admin.lockedUntil.getTime() > Date.now()) {
      throw new AppError(
        "Account temporarily locked due to repeated failed attempts. Try again later.",
        423,
        "ACCOUNT_LOCKED"
      );
    }

    const validPassword = verifyPassword(body.password, admin.passwordHash);
    if (!validPassword) {
      const nextAttempts = admin.failedLoginAttempts + 1;
      const lockedUntil =
        nextAttempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000) : null;
      await db
        .update(adminUsers)
        .set({
          failedLoginAttempts: sql`${adminUsers.failedLoginAttempts} + 1`,
          lockedUntil,
          updatedAt: new Date(),
        })
        .where(eq(adminUsers.id, admin.id));
      throw new AppError("Invalid email or password.", 401, "INVALID_CREDENTIALS");
    }

    if (admin.totpSecret) {
      if (!body.totpCode || !verifyTotp(admin.totpSecret, body.totpCode)) {
        throw new AppError("Valid 2FA authenticator code required.", 401, "TOTP_REQUIRED");
      }
    }

    await db
      .update(adminUsers)
      .set({
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(adminUsers.id, admin.id));

    const session = await createAdminSession(admin.id, {
      ip,
      userAgent: req.headers.get("user-agent") ?? undefined,
    });
    await setAdminSessionCookie(session.token, session.expiresAt);

    await writeAuditLog(db, {
      actorType: "ADMIN",
      actorId: admin.id,
      actorLabel: `${admin.name} (${admin.role})`,
      action: "ADMIN_LOGIN",
      entityType: "admin_user",
      entityId: admin.id,
      ip,
    });

    return NextResponse.json({
      admin: {
        id: admin.id,
        email: admin.email,
        name: admin.name,
        role: admin.role,
        mustChangePassword: admin.mustChangePassword,
      },
    });
  } catch (err) {
    return jsonError(err);
  }
}
