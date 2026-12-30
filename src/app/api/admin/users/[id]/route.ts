import { NextResponse } from "next/server";
import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import {
  auditLogs,
  bookings,
  deviceTokens,
  disputes,
  marketplaceBookings,
  reviews,
  sessions,
  users,
  venues,
} from "@/db/schema";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { writeAuditLog } from "@/lib/audit";
import { AppError, assertSameOrigin, jsonError } from "@/lib/http";
import { getClientIp } from "@/lib/utils";

const uuidSchema = z.string().uuid();
const patchUserSchema = z.object({
  isBlocked: z.boolean().optional(),
  username: z.string().trim().min(1).max(60).optional(),
  resetWarnings: z.boolean().optional(),
});

const ACTIVE_STATUSES = [
  "PENDING_PAYMENT",
  "PENDING_APPROVAL",
  "APPROVED",
  "ATTENDANCE_CONFIRMED",
  "CHECKED_IN",
] as const;

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) throw new AppError("Unauthorized", 401, "UNAUTHORIZED");
    if (admin.role !== "SUPER_ADMIN") {
      throw new AppError("Only Super Admin can inspect users.", 403, "FORBIDDEN");
    }

    const { id } = await context.params;
    const parsedId = uuidSchema.safeParse(id);
    if (!parsedId.success) throw new AppError("Invalid user ID.", 400, "BAD_REQUEST");

    const db = await getDb();
    const [user] = await db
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
      .where(eq(users.id, parsedId.data));

    if (!user) throw new AppError("User not found.", 404, "NOT_FOUND");

    const [recentBookings, userDisputes, userSessions, userDevices, userAudits] =
      await Promise.all([
        db
          .select({
            id: marketplaceBookings.id,
            bookingCode: marketplaceBookings.bookingCode,
            venueName: venues.name,
            businessDate: marketplaceBookings.businessDate,
            startAt: marketplaceBookings.startAt,
            endAt: marketplaceBookings.endAt,
            status: marketplaceBookings.status,
            collectionStatus: marketplaceBookings.collectionStatus,
            totalPaise: marketplaceBookings.totalPaise,
            actualCollectedPaise: marketplaceBookings.actualCollectedPaise,
            createdAt: marketplaceBookings.createdAt,
          })
          .from(marketplaceBookings)
          .innerJoin(venues, eq(marketplaceBookings.venueId, venues.id))
          .where(eq(marketplaceBookings.customerId, user.id))
          .orderBy(desc(marketplaceBookings.createdAt))
          .limit(12),
        db
          .select({
            id: disputes.id,
            bookingId: disputes.bookingId,
            status: disputes.status,
            reason: disputes.description,
            createdAt: disputes.createdAt,
          })
          .from(disputes)
          .where(eq(disputes.customerId, user.id))
          .orderBy(desc(disputes.createdAt))
          .limit(5),
        db
          .select({
            id: sessions.id,
            deviceName: sessions.deviceName,
            authKind: sessions.authKind,
            createdAt: sessions.createdAt,
            expiresAt: sessions.expiresAt,
          })
          .from(sessions)
          .where(
            and(
              eq(sessions.subjectType, "USER"),
              eq(sessions.subjectId, user.id),
              isNull(sessions.revokedAt)
            )
          ),
        db
          .select({ id: deviceTokens.id, platform: deviceTokens.platform })
          .from(deviceTokens)
          .where(
            and(
              eq(deviceTokens.subjectType, "USER"),
              eq(deviceTokens.subjectId, user.id)
            )
          ),
        db
          .select({
            id: auditLogs.id,
            action: auditLogs.action,
            actorLabel: auditLogs.actorLabel,
            createdAt: auditLogs.createdAt,
          })
          .from(auditLogs)
          .where(and(eq(auditLogs.entityType, "USER"), eq(auditLogs.entityId, user.id)))
          .orderBy(desc(auditLogs.createdAt))
          .limit(10),
      ]);

    const isDeleted = Boolean(user.deletedAt);
    return NextResponse.json({
      user: {
        ...user,
        email: isDeleted ? null : user.email,
        phoneE164: isDeleted ? null : user.phoneE164,
        avatarUrl: isDeleted ? null : user.avatarUrl,
        isDeleted,
      },
      recentBookings,
      disputes: userDisputes,
      activeSessions: userSessions,
      registeredDevices: userDevices.length,
      auditEvents: userAudits,
    });
  } catch (err) {
    return jsonError(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    assertSameOrigin(req);
    const admin = await getCurrentAdmin();
    if (!admin) throw new AppError("Unauthorized", 401, "UNAUTHORIZED");
    if (admin.role !== "SUPER_ADMIN") {
      throw new AppError("Only Super Admin can update users.", 403, "FORBIDDEN");
    }

    const { id } = await context.params;
    const parsedId = uuidSchema.safeParse(id);
    if (!parsedId.success) throw new AppError("Invalid user ID.", 400, "BAD_REQUEST");

    const body = patchUserSchema.parse(await req.json());
    const db = await getDb();
    const [existing] = await db
      .select()
      .from(users)
      .where(eq(users.id, parsedId.data));
    if (!existing) throw new AppError("User not found.", 404, "NOT_FOUND");
    if (existing.deletedAt) {
      throw new AppError("Deleted accounts cannot be modified.", 409, "USER_DELETED");
    }

    const now = new Date();
    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          ...(body.isBlocked !== undefined ? { isBlocked: body.isBlocked } : {}),
          ...(body.username !== undefined ? { username: body.username } : {}),
          ...(body.resetWarnings
            ? {
                warningCount: 0,
                noShowCount: 0,
                freeBookingRestrictedUntil: null,
              }
            : {}),
          updatedAt: now,
        })
        .where(eq(users.id, existing.id));

      if (body.isBlocked === true) {
        await tx
          .update(sessions)
          .set({ revokedAt: now })
          .where(
            and(
              eq(sessions.subjectType, "USER"),
              eq(sessions.subjectId, existing.id),
              isNull(sessions.revokedAt)
            )
          );
      }
    });

    await writeAuditLog(db, {
      actorType: "ADMIN",
      actorId: admin.id,
      actorLabel: admin.email,
      action:
        body.isBlocked === true
          ? "USER_BLOCKED"
          : body.isBlocked === false
            ? "USER_UNBLOCKED"
            : "USER_UPDATED",
      entityType: "USER",
      entityId: existing.id,
      afterJson: body,
      ip: getClientIp(req),
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return jsonError(err);
  }
}

/**
 * Removes a user and deletes their personal data:
 * - If zero bookings / legacy bookings / disputes / reviews exist: HARD DELETES the user row.
 * - If historical records exist: ANONYMIZES all PII in-place, revokes all sessions &
 *   device tokens, redacts booking customer contact info, and preserves financial ledger integrity.
 * - Blocks removal with 409 if active future bookings or open disputes exist unless ?force=true.
 */
export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    assertSameOrigin(req);
    const admin = await getCurrentAdmin();
    if (!admin) throw new AppError("Unauthorized", 401, "UNAUTHORIZED");
    if (admin.role !== "SUPER_ADMIN") {
      throw new AppError("Only Super Admin can remove users.", 403, "FORBIDDEN");
    }

    const { id } = await context.params;
    const parsedId = uuidSchema.safeParse(id);
    if (!parsedId.success) throw new AppError("Invalid user ID.", 400, "BAD_REQUEST");

    const url = new URL(req.url);
    const force = url.searchParams.get("force") === "true";

    const db = await getDb();
    const [existing] = await db
      .select()
      .from(users)
      .where(eq(users.id, parsedId.data));
    if (!existing) throw new AppError("User not found.", 404, "NOT_FOUND");

    const [mBookings, lBookings, uDisputes, uReviews] = await Promise.all([
      db
        .select({
          id: marketplaceBookings.id,
          bookingCode: marketplaceBookings.bookingCode,
          status: marketplaceBookings.status,
          collectionStatus: marketplaceBookings.collectionStatus,
        })
        .from(marketplaceBookings)
        .where(eq(marketplaceBookings.customerId, existing.id)),
      db
        .select({ id: bookings.id })
        .from(bookings)
        .where(eq(bookings.userId, existing.id)),
      db
        .select({ id: disputes.id, status: disputes.status })
        .from(disputes)
        .where(eq(disputes.customerId, existing.id)),
      db
        .select({ id: reviews.id })
        .from(reviews)
        .where(eq(reviews.customerId, existing.id)),
    ]);

    const blockingBookings = mBookings.filter(
      (b) =>
        (ACTIVE_STATUSES as readonly string[]).includes(b.status) ||
        b.collectionStatus === "DISPUTED"
    );
    const openDisputes = uDisputes.filter(
      (d) => d.status === "OPEN" || d.status === "UNDER_REVIEW"
    );

    if (!force && (blockingBookings.length > 0 || openDisputes.length > 0)) {
      return NextResponse.json(
        {
          error: `User has ${blockingBookings.length} active booking(s) and ${openDisputes.length} open dispute(s). Resolve them first or confirm force removal.`,
          code: "HAS_ACTIVE_OBLIGATIONS",
          blockingBookingCount: blockingBookings.length,
          openDisputeCount: openDisputes.length,
        },
        { status: 409 }
      );
    }

    const hasHistory =
      mBookings.length > 0 ||
      lBookings.length > 0 ||
      uDisputes.length > 0 ||
      uReviews.length > 0;
    const now = new Date();

    if (!hasHistory) {
      await db.transaction(async (tx) => {
        await tx
          .delete(sessions)
          .where(
            and(eq(sessions.subjectType, "USER"), eq(sessions.subjectId, existing.id))
          );
        await tx
          .delete(deviceTokens)
          .where(
            and(
              eq(deviceTokens.subjectType, "USER"),
              eq(deviceTokens.subjectId, existing.id)
            )
          );
        await tx.delete(users).where(eq(users.id, existing.id));
      });

      await writeAuditLog(db, {
        actorType: "ADMIN",
        actorId: admin.id,
        actorLabel: admin.email,
        action: "USER_HARD_DELETED",
        entityType: "USER",
        entityId: existing.id,
        afterJson: { hadHistory: false, forced: force },
        ip: getClientIp(req),
      });

      return NextResponse.json({ deleted: true, mode: "HARD_DELETE" });
    }

    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          phoneE164: `deleted:${existing.id}`,
          email: `deleted:${existing.id}@deleted.invalid`,
          googleSub: null,
          avatarUrl: null,
          username: "Deleted User",
          isBlocked: true,
          deletedAt: now,
          updatedAt: now,
        })
        .where(eq(users.id, existing.id));

      if (mBookings.length > 0) {
        await tx
          .update(marketplaceBookings)
          .set({
            customerName: "Deleted User",
            customerPhone: "",
            updatedAt: now,
          })
          .where(eq(marketplaceBookings.customerId, existing.id));
      }

      if (lBookings.length > 0) {
        await tx
          .update(bookings)
          .set({
            customerName: "Deleted User",
            customerPhone: "",
            updatedAt: now,
          })
          .where(eq(bookings.userId, existing.id));
      }

      await tx
        .update(sessions)
        .set({ revokedAt: now })
        .where(
          and(
            eq(sessions.subjectType, "USER"),
            eq(sessions.subjectId, existing.id),
            isNull(sessions.revokedAt)
          )
        );

      await tx
        .delete(deviceTokens)
        .where(
          and(
            eq(deviceTokens.subjectType, "USER"),
            eq(deviceTokens.subjectId, existing.id)
          )
        );

      // Clear any pending dispute/session ties that might store user text only if no active dispute
      if (blockingBookings.length > 0 && force) {
        await tx
          .update(marketplaceBookings)
          .set({
            customerName: "Deleted User",
            customerPhone: "",
            updatedAt: now,
          })
          .where(
            and(
              eq(marketplaceBookings.customerId, existing.id),
              or(
                inArray(marketplaceBookings.status, [...ACTIVE_STATUSES]),
                eq(marketplaceBookings.collectionStatus, "DISPUTED")
              )
            )
          );
      }
    });

    await writeAuditLog(db, {
      actorType: "ADMIN",
      actorId: admin.id,
      actorLabel: admin.email,
      action: "USER_REMOVED_ANONYMIZED",
      entityType: "USER",
      entityId: existing.id,
      afterJson: {
        hadHistory: true,
        forced: force,
        bookingsCount: mBookings.length,
        legacyBookingsCount: lBookings.length,
      },
      ip: getClientIp(req),
    });

    return NextResponse.json({ deleted: true, mode: "ANONYMIZE" });
  } catch (err) {
    return jsonError(err);
  }
}
