import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { adminUsers, roleAssignments, venues } from "@/db/schema";
import { verifyTotp } from "@/lib/admin-auth";
import { verifyPassword } from "@/lib/crypto";
import { AppError, jsonError } from "@/lib/http";
import { issueMobileTokenPair } from "@/lib/marketplace/jwt";
import { assertMobileRoleAllowed } from "@/lib/marketplace/permissions";
import { checkRateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/utils";

const staffLoginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(6).max(128),
  totpCode: z.string().trim().optional(),
  deviceName: z.string().trim().max(120).optional(),
});

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const rl = await checkRateLimit(`staff-login:${ip}`, 15, 900, {
      failClosed: true,
    });
    if (!rl.allowed) {
      throw new AppError(
        rl.unavailable
          ? "Security rate limiter unavailable. Please retry shortly."
          : "Too many login attempts. Please wait and try again.",
        rl.unavailable ? 503 : 429,
        rl.unavailable ? "RATE_LIMIT_UNAVAILABLE" : "RATE_LIMITED"
      );
    }

    const body = staffLoginSchema.parse(await req.json());
    const db = await getDb();
    const now = new Date();

    const [admin] = await db
      .select()
      .from(adminUsers)
      .where(eq(adminUsers.email, body.email));

    if (!admin || !admin.isActive) {
      throw new AppError("Invalid email or password.", 401, "UNAUTHORIZED");
    }
    if (admin.lockedUntil && admin.lockedUntil.getTime() > now.getTime()) {
      throw new AppError(
        "Account temporarily locked. Please try again later.",
        423,
        "ACCOUNT_LOCKED"
      );
    }

    const ok = verifyPassword(body.password, admin.passwordHash);
    if (!ok) {
      const attempts = (admin.failedLoginAttempts ?? 0) + 1;
      await db
        .update(adminUsers)
        .set({
          failedLoginAttempts: attempts,
          lockedUntil:
            attempts >= 5 ? new Date(now.getTime() + 15 * 60_000) : admin.lockedUntil,
          updatedAt: now,
        })
        .where(eq(adminUsers.id, admin.id));
      throw new AppError("Invalid email or password.", 401, "UNAUTHORIZED");
    }

    if (admin.totpSecret) {
      if (!body.totpCode || !verifyTotp(admin.totpSecret, body.totpCode)) {
        throw new AppError("Valid authenticator code required.", 401, "UNAUTHORIZED");
      }
    }

    // Strict mobile role gate: OWNER, MANAGER, and SUPER_ADMIN are web-only
    assertMobileRoleAllowed(admin.role);

    await db
      .update(adminUsers)
      .set({ failedLoginAttempts: 0, lockedUntil: null, updatedAt: now })
      .where(eq(adminUsers.id, admin.id));

    const tokens = await issueMobileTokenPair(db, {
      subjectId: admin.id,
      role: "STAFF",
      deviceName: body.deviceName,
      userAgent: req.headers.get("user-agent") ?? undefined,
      now,
    });

    const assignments = await db
      .select({
        venueId: roleAssignments.venueId,
        permissions: roleAssignments.permissions,
        venueName: venues.name,
        venueTimezone: venues.timezone,
      })
      .from(roleAssignments)
      .innerJoin(venues, eq(roleAssignments.venueId, venues.id))
      .where(
        and(
          eq(roleAssignments.adminUserId, admin.id),
          eq(roleAssignments.role, "STAFF"),
          eq(roleAssignments.isActive, true)
        )
      );

    return NextResponse.json({
      ...tokens,
      user: {
        id: admin.id,
        role: "STAFF",
        email: admin.email,
        name: admin.name,
        assignedVenues: assignments,
      },
    });
  } catch (err) {
    return jsonError(err);
  }
}
