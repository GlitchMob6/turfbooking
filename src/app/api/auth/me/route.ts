import { NextResponse } from "next/server";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { bookings, users } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { tryVerifyBearerFromRequest } from "@/lib/marketplace/jwt";
import { getSystemSettings } from "@/lib/settings";
import { jsonError } from "@/lib/http";

export async function GET(req: Request) {
  try {
    const db = await getDb();
    let user: {
      id: string;
      phoneE164: string | null;
      email: string | null;
      avatarUrl: string | null;
      authProvider: "PHONE_OTP" | "GOOGLE" | "BOTH";
      username: string | null;
      warningCount?: number;
      freeBookingRestrictedUntil?: Date | null;
    } | null = null;

    const bearer = await tryVerifyBearerFromRequest(req);
    if (bearer) {
      if (bearer.role === "CUSTOMER") {
        const [row] = await db
          .select({
            id: users.id,
            phoneE164: users.phoneE164,
            email: users.email,
            avatarUrl: users.avatarUrl,
            authProvider: users.authProvider,
            username: users.username,
            warningCount: users.warningCount,
            freeBookingRestrictedUntil: users.freeBookingRestrictedUntil,
            isBlocked: users.isBlocked,
            deletedAt: users.deletedAt,
          })
          .from(users)
          .where(eq(users.id, bearer.sub));
        if (row && !row.isBlocked && !row.deletedAt) {
          user = row;
        }
      }
    } else {
      user = await getCurrentUser();
    }

    if (!user) {
      return NextResponse.json({ user: null });
    }

    const settings = await getSystemSettings(db);
    const now = new Date();

    const unpaidRows = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(bookings)
      .where(
        and(
          eq(bookings.userId, user.id),
          inArray(bookings.status, ["HOLD", "CONFIRMED"]),
          eq(bookings.paymentStatus, "UNPAID"),
          gt(bookings.endAt, now)
        )
      );

    return NextResponse.json({
      user: {
        id: user.id,
        role: "CUSTOMER",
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
        activeUnpaidCount: Number(unpaidRows[0]?.count ?? 0),
        maxUnpaidAllowed: settings.max_unpaid_bookings_per_user,
      },
    });
  } catch (err) {
    return jsonError(err);
  }
}
