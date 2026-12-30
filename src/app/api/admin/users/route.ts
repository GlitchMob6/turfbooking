import { NextResponse } from "next/server";
import { desc, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import {
  bookings,
  disputes,
  marketplaceBookings,
  reviews,
  sessions,
  users,
} from "@/db/schema";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { AppError, jsonError } from "@/lib/http";

const ACTIVE_BOOKING_STATUSES = new Set([
  "PENDING_PAYMENT",
  "PENDING_APPROVAL",
  "APPROVED",
  "ATTENDANCE_CONFIRMED",
  "CHECKED_IN",
]);

export async function GET(req: Request) {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) throw new AppError("Unauthorized", 401, "UNAUTHORIZED");
    if (admin.role !== "SUPER_ADMIN") {
      throw new AppError(
        "Only Super Admin can access the user database.",
        403,
        "FORBIDDEN"
      );
    }

    const url = new URL(req.url);
    const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
    const statusFilter = (url.searchParams.get("status") ?? "ALL").toUpperCase();
    const authFilter = (url.searchParams.get("auth") ?? "ALL").toUpperCase();
    const phoneFilter = (url.searchParams.get("phone") ?? "ALL").toUpperCase();

    const db = await getDb();
    const [
      allUsers,
      allBookings,
      allLegacyBookings,
      allDisputes,
      allReviews,
      activeSessions,
    ] = await Promise.all([
      db
        .select({
          id: users.id,
          username: users.username,
          email: users.email,
          phoneE164: users.phoneE164,
          avatarUrl: users.avatarUrl,
          authProvider: users.authProvider,
          isBlocked: users.isBlocked,
          noShowCount: users.noShowCount,
          warningCount: users.warningCount,
          freeBookingRestrictedUntil: users.freeBookingRestrictedUntil,
          deletedAt: users.deletedAt,
          createdAt: users.createdAt,
          updatedAt: users.updatedAt,
        })
        .from(users)
        .orderBy(desc(users.createdAt)),
      db
        .select({
          customerId: marketplaceBookings.customerId,
          status: marketplaceBookings.status,
          collectionStatus: marketplaceBookings.collectionStatus,
          totalPaise: marketplaceBookings.totalPaise,
          actualCollectedPaise: marketplaceBookings.actualCollectedPaise,
          createdAt: marketplaceBookings.createdAt,
        })
        .from(marketplaceBookings),
      db.select({ userId: bookings.userId }).from(bookings),
      db
        .select({ customerId: disputes.customerId, status: disputes.status })
        .from(disputes),
      db.select({ customerId: reviews.customerId }).from(reviews),
      db
        .select({ subjectId: sessions.subjectId })
        .from(sessions)
        .where(isNull(sessions.revokedAt)),
    ]);

    const bookingAgg = new Map<
      string,
      {
        total: number;
        active: number;
        completed: number;
        cancelled: number;
        spentPaise: number;
        lastBookingAt: string | null;
      }
    >();
    let platformTotalBookings = 0;
    let platformTotalCollectedPaise = 0;

    for (const b of allBookings) {
      if (!b.customerId) continue;
      platformTotalBookings += 1;
      const collected = b.actualCollectedPaise ?? (b.status === "COMPLETED" ? b.totalPaise : 0);
      platformTotalCollectedPaise += collected;

      const cur = bookingAgg.get(b.customerId) ?? {
        total: 0,
        active: 0,
        completed: 0,
        cancelled: 0,
        spentPaise: 0,
        lastBookingAt: null,
      };
      cur.total += 1;
      if (
        ACTIVE_BOOKING_STATUSES.has(b.status) ||
        b.collectionStatus === "DISPUTED"
      ) {
        cur.active += 1;
      }
      if (b.status === "COMPLETED") cur.completed += 1;
      if (
        b.status === "CANCELLED_BY_CUSTOMER" ||
        b.status === "CANCELLED_BY_VENUE" ||
        b.status === "AUTO_CANCELLED_NO_CONFIRM" ||
        b.status === "REJECTED"
      ) {
        cur.cancelled += 1;
      }
      cur.spentPaise += collected;
      const iso = b.createdAt.toISOString();
      if (!cur.lastBookingAt || iso > cur.lastBookingAt) cur.lastBookingAt = iso;
      bookingAgg.set(b.customerId, cur);
    }

    const legacyCountByUser = new Map<string, number>();
    for (const lb of allLegacyBookings) {
      if (!lb.userId) continue;
      legacyCountByUser.set(lb.userId, (legacyCountByUser.get(lb.userId) ?? 0) + 1);
    }

    const openDisputesByUser = new Map<string, number>();
    const totalDisputesByUser = new Map<string, number>();
    for (const d of allDisputes) {
      totalDisputesByUser.set(
        d.customerId,
        (totalDisputesByUser.get(d.customerId) ?? 0) + 1
      );
      if (d.status === "OPEN" || d.status === "UNDER_REVIEW") {
        openDisputesByUser.set(
          d.customerId,
          (openDisputesByUser.get(d.customerId) ?? 0) + 1
        );
      }
    }

    const reviewsByUser = new Map<string, number>();
    for (const r of allReviews) {
      reviewsByUser.set(r.customerId, (reviewsByUser.get(r.customerId) ?? 0) + 1);
    }

    const sessionsByUser = new Map<string, number>();
    for (const s of activeSessions) {
      sessionsByUser.set(s.subjectId, (sessionsByUser.get(s.subjectId) ?? 0) + 1);
    }

    let activeUsers = 0;
    let blockedUsers = 0;
    let deletedUsers = 0;
    let verifiedPhoneCount = 0;
    let googleUsersCount = 0;

    const enriched = allUsers.map((u) => {
      const isDeleted = Boolean(u.deletedAt);
      const hasPhone =
        Boolean(u.phoneE164) && !(u.phoneE164 ?? "").startsWith("deleted:");
      if (isDeleted) deletedUsers += 1;
      else if (u.isBlocked) blockedUsers += 1;
      else activeUsers += 1;

      if (!isDeleted && hasPhone) verifiedPhoneCount += 1;
      if (
        !isDeleted &&
        (u.authProvider === "GOOGLE" || u.authProvider === "BOTH")
      ) {
        googleUsersCount += 1;
      }

      const b = bookingAgg.get(u.id);
      const legacyCount = legacyCountByUser.get(u.id) ?? 0;
      const reviewCount = reviewsByUser.get(u.id) ?? 0;
      const totalDisputes = totalDisputesByUser.get(u.id) ?? 0;
      const hasHistory =
        (b?.total ?? 0) > 0 ||
        legacyCount > 0 ||
        reviewCount > 0 ||
        totalDisputes > 0;

      return {
        id: u.id,
        username: u.username,
        email: isDeleted ? null : u.email,
        phoneE164: isDeleted ? null : u.phoneE164,
        avatarUrl: isDeleted ? null : u.avatarUrl,
        authProvider: u.authProvider,
        hasPhone,
        isBlocked: u.isBlocked,
        isDeleted,
        status: isDeleted ? "DELETED" : u.isBlocked ? "BLOCKED" : "ACTIVE",
        noShowCount: u.noShowCount,
        warningCount: u.warningCount,
        freeBookingRestrictedUntil: u.freeBookingRestrictedUntil,
        deletedAt: u.deletedAt,
        createdAt: u.createdAt,
        updatedAt: u.updatedAt,
        bookingCount: b?.total ?? 0,
        activeBookingCount: b?.active ?? 0,
        completedBookingCount: b?.completed ?? 0,
        cancelledBookingCount: b?.cancelled ?? 0,
        totalSpentPaise: b?.spentPaise ?? 0,
        lastBookingAt: b?.lastBookingAt ?? null,
        legacyBookingCount: legacyCount,
        openDisputeCount: openDisputesByUser.get(u.id) ?? 0,
        reviewCount,
        activeSessionCount: sessionsByUser.get(u.id) ?? 0,
        removalMode: hasHistory ? "ANONYMIZE" : "HARD_DELETE",
      };
    });

    const filtered = enriched.filter((u) => {
      if (statusFilter !== "ALL" && u.status !== statusFilter) return false;
      if (authFilter !== "ALL" && u.authProvider !== authFilter) return false;
      if (phoneFilter === "VERIFIED" && !u.hasPhone) return false;
      if (phoneFilter === "NEEDS_PHONE" && (u.hasPhone || u.isDeleted)) {
        return false;
      }
      if (q) {
        const hay = [
          u.username ?? "",
          u.email ?? "",
          u.phoneE164 ?? "",
          u.id,
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return NextResponse.json({
      stats: {
        totalUsers: allUsers.length,
        activeUsers,
        blockedUsers,
        deletedUsers,
        verifiedPhoneCount,
        googleUsersCount,
        totalBookings: platformTotalBookings,
        totalCollectedPaise: platformTotalCollectedPaise,
      },
      users: filtered,
    });
  } catch (err) {
    return jsonError(err);
  }
}
