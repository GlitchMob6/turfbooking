import { and, eq, inArray, isNull, or } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  adminUsers,
  auditLogs,
  deviceTokens,
  disputes,
  marketplaceBookings,
  sessions,
  users,
} from "@/db/schema";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { getCurrentUser } from "@/lib/auth";
import { AppError, assertSameOrigin } from "@/lib/http";
import { tryVerifyBearerFromRequest } from "./jwt";
import type { AdminActor } from "./permissions";

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function assertCookieMutationOrigin(req: Request): void {
  if (MUTATION_METHODS.has(req.method.toUpperCase())) {
    assertSameOrigin(req);
  }
}

export interface ResolvedCustomerAuth {
  id: string;
  phoneE164: string | null;
  email: string | null;
  avatarUrl: string | null;
  username: string | null;
  authMode: "BEARER" | "COOKIE";
}

/**
 * Dual authentication for Customer routes:
 * - If Authorization: Bearer <jwt> is present, validates STRICTLY as CUSTOMER JWT (never falls back to cookie).
 * - Otherwise falls back to existing HttpOnly web session cookie.
 */
export async function requireCustomerAuth(
  req: Request,
  db: AppDb
): Promise<ResolvedCustomerAuth> {
  const bearer = await tryVerifyBearerFromRequest(req);
  if (bearer) {
    if (bearer.role !== "CUSTOMER") {
      throw new AppError("Customer account required.", 403, "PERMISSION_DENIED");
    }
    const [u] = await db
      .select({
        id: users.id,
        phoneE164: users.phoneE164,
        email: users.email,
        avatarUrl: users.avatarUrl,
        username: users.username,
        isBlocked: users.isBlocked,
        deletedAt: users.deletedAt,
      })
      .from(users)
      .where(eq(users.id, bearer.sub));
    if (!u || u.isBlocked || u.deletedAt) {
      throw new AppError("Account unavailable.", 401, "SESSION_REVOKED");
    }
    return {
      id: u.id,
      phoneE164: u.phoneE164,
      email: u.email,
      avatarUrl: u.avatarUrl,
      username: u.username,
      authMode: "BEARER",
    };
  }

  const cookieUser = await getCurrentUser();
  if (!cookieUser) {
    throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
  }
  assertCookieMutationOrigin(req);
  return {
    id: cookieUser.id,
    phoneE164: cookieUser.phoneE164,
    email: cookieUser.email,
    avatarUrl: cookieUser.avatarUrl,
    username: cookieUser.username,
    authMode: "COOKIE",
  };
}

/**
 * Dual authentication for Staff / Owner / Manager / Super Admin routes:
 * - Bearer JWT is allowed ONLY for STAFF (web-only roles are blocked at token issuance too).
 * - Invalid/malformed Bearer throws 401 immediately (never falls back to cookie or bypasses CSRF).
 * - Cookie auth preserves full web portal access for SUPER_ADMIN, OWNER, MANAGER, and STAFF,
 *   and enforces strict Same-Origin CSRF checks on all state-mutating methods.
 */
export async function requireAdminActorAuth(
  req: Request,
  db: AppDb
): Promise<AdminActor & { email: string; name: string; authMode: "BEARER" | "COOKIE" }> {
  const bearer = await tryVerifyBearerFromRequest(req);
  if (bearer) {
    if (bearer.role !== "STAFF") {
      throw new AppError(
        "Please use the BookYourPlay Web Portal for this role.",
        403,
        "MOBILE_ROLE_NOT_ALLOWED"
      );
    }
    const [a] = await db
      .select({
        id: adminUsers.id,
        email: adminUsers.email,
        name: adminUsers.name,
        role: adminUsers.role,
        isActive: adminUsers.isActive,
      })
      .from(adminUsers)
      .where(eq(adminUsers.id, bearer.sub));
    if (!a || !a.isActive || a.role !== "STAFF") {
      throw new AppError("Account unavailable.", 401, "SESSION_REVOKED");
    }
    return {
      id: a.id,
      email: a.email,
      name: a.name,
      role: a.role,
      authMode: "BEARER",
    };
  }

  const cookieAdmin = await getCurrentAdmin();
  if (!cookieAdmin) {
    throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
  }
  assertCookieMutationOrigin(req);
  return {
    id: cookieAdmin.id,
    email: cookieAdmin.email,
    name: cookieAdmin.name,
    role: cookieAdmin.role,
    authMode: "COOKIE",
  };
}

/**
 * Google Play compliant account deletion service:
 * - Blocks deletion if active/future bookings, open disputes, or unpaid obligations exist.
 * - When eligible, revokes all sessions & FCM tokens, anonymizes PII, and retains
 *   historical financial/booking/audit records for statutory compliance.
 */
export async function deleteCustomerAccountSafely(
  db: AppDb,
  customerId: string,
  now: Date = new Date()
) {
  const activeStatuses = [
    "PENDING_PAYMENT",
    "PENDING_APPROVAL",
    "APPROVED",
    "ATTENDANCE_CONFIRMED",
    "CHECKED_IN",
  ] as const;

  const blockingBookings = await db
    .select({
      id: marketplaceBookings.id,
      bookingCode: marketplaceBookings.bookingCode,
      status: marketplaceBookings.status,
      collectionStatus: marketplaceBookings.collectionStatus,
      startAt: marketplaceBookings.startAt,
    })
    .from(marketplaceBookings)
    .where(
      and(
        eq(marketplaceBookings.customerId, customerId),
        or(
          inArray(marketplaceBookings.status, [...activeStatuses]),
          eq(marketplaceBookings.collectionStatus, "DISPUTED")
        )
      )
    );

  const openDisputes = await db
    .select({ id: disputes.id, bookingId: disputes.bookingId })
    .from(disputes)
    .where(
      and(
        eq(disputes.customerId, customerId),
        inArray(disputes.status, ["OPEN", "UNDER_REVIEW"])
      )
    );

  if (blockingBookings.length > 0 || openDisputes.length > 0) {
    return {
      deleted: false as const,
      blockingBookings,
      openDisputeCount: openDisputes.length,
    };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({
        phoneE164: `deleted:${customerId}`,
        email: `deleted:${customerId}@deleted.invalid`,
        googleSub: null,
        avatarUrl: null,
        username: "Deleted User",
        isBlocked: true,
        deletedAt: now,
        updatedAt: now,
      })
      .where(eq(users.id, customerId));

    await tx
      .update(marketplaceBookings)
      .set({
        customerName: "Deleted User",
        customerPhone: "",
        updatedAt: now,
      })
      .where(eq(marketplaceBookings.customerId, customerId));

    await tx
      .update(sessions)
      .set({ revokedAt: now })
      .where(
        and(
          eq(sessions.subjectType, "USER"),
          eq(sessions.subjectId, customerId),
          isNull(sessions.revokedAt)
        )
      );

    await tx
      .delete(deviceTokens)
      .where(
        and(
          eq(deviceTokens.subjectType, "USER"),
          eq(deviceTokens.subjectId, customerId)
        )
      );

    await tx.insert(auditLogs).values({
      actorType: "USER",
      actorId: customerId,
      actorLabel: "Deleted User",
      action: "ACCOUNT_DELETED_ANONYMIZED",
      entityType: "USER",
      entityId: customerId,
      createdAt: now,
    });
  });

  return { deleted: true as const };
}
