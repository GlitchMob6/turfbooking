import { NextResponse } from "next/server";
import { and, eq, or } from "drizzle-orm";
import { getDb } from "@/db";
import {
  adminUsers,
  bookings,
  changeRequests,
  deviceTokens,
  disputes,
  marketplaceBookings,
  owners,
  platformPolicies,
  pricingHistory,
  sessions,
  systemSettings,
  venueHolidays,
  venues,
} from "@/db/schema";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { staffPatchSchema } from "@/lib/validation";
import { hashPassword } from "@/lib/crypto";
import { writeAuditLog } from "@/lib/audit";
import { getClientIp } from "@/lib/utils";
import { AppError, assertSameOrigin, jsonError } from "@/lib/http";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    assertSameOrigin(req);
    const admin = await getCurrentAdmin();
    if (!admin) throw new AppError("Unauthorized", 401, "UNAUTHORIZED");
    if (admin.role !== "SUPER_ADMIN") {
      throw new AppError("Only Super Admin can update staff.", 403, "FORBIDDEN");
    }

    const { id } = await context.params;
    const body = staffPatchSchema.parse(await req.json());
    const db = await getDb();

    const [target] = await db.select().from(adminUsers).where(eq(adminUsers.id, id));
    if (!target) throw new AppError("Staff user not found.", 404, "NOT_FOUND");

    if (target.id === admin.id && body.isActive === false) {
      throw new AppError("You cannot deactivate your own account.", 400, "SELF_LOCKOUT");
    }

    const updates: Partial<typeof adminUsers.$inferInsert> = { updatedAt: new Date() };
    if (body.isActive !== undefined) updates.isActive = body.isActive;
    if (body.role !== undefined) updates.role = body.role;
    if (body.newPassword) {
      updates.passwordHash = hashPassword(body.newPassword);
      updates.failedLoginAttempts = 0;
      updates.lockedUntil = null;
    }

    const [updated] = await db
      .update(adminUsers)
      .set(updates)
      .where(eq(adminUsers.id, id))
      .returning({
        id: adminUsers.id,
        email: adminUsers.email,
        name: adminUsers.name,
        role: adminUsers.role,
        isActive: adminUsers.isActive,
      });

    // Revoke active sessions immediately if deactivated or password reset
    if (body.isActive === false || body.newPassword) {
      await db
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(sessions.subjectType, "ADMIN"), eq(sessions.subjectId, id)));
    }

    await writeAuditLog(db, {
      actorType: "ADMIN",
      actorId: admin.id,
      actorLabel: `${admin.name} (${admin.role})`,
      action: "STAFF_UPDATED",
      entityType: "admin_user",
      entityId: id,
      afterJson: {
        isActive: body.isActive,
        role: body.role,
        passwordReset: Boolean(body.newPassword),
      },
      ip: getClientIp(req),
    });

    return NextResponse.json({ staff: updated });
  } catch (err) {
    return jsonError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    assertSameOrigin(req);
    const admin = await getCurrentAdmin();
    if (!admin) throw new AppError("Unauthorized", 401, "UNAUTHORIZED");
    if (admin.role !== "SUPER_ADMIN") {
      throw new AppError("Only Super Admin can delete staff accounts.", 403, "FORBIDDEN");
    }

    const { id } = await context.params;
    if (id === admin.id) {
      throw new AppError("You cannot delete your own account.", 400, "SELF_LOCKOUT");
    }

    const db = await getDb();
    const [target] = await db.select().from(adminUsers).where(eq(adminUsers.id, id));
    if (!target) throw new AppError("Staff user not found.", 404, "NOT_FOUND");

    if (target.role === "OWNER") {
      throw new AppError(
        "Delete Owner accounts from the Owners section (/admin/marketplace).",
        400,
        "USE_OWNER_ENDPOINT"
      );
    }

    if (target.role === "SUPER_ADMIN") {
      const activeSuperAdmins = await db
        .select({ id: adminUsers.id })
        .from(adminUsers)
        .where(and(eq(adminUsers.role, "SUPER_ADMIN"), eq(adminUsers.isActive, true)));
      if (activeSuperAdmins.length <= 1 && target.isActive) {
        throw new AppError(
          "Cannot delete the last active Super Admin account.",
          409,
          "LAST_SUPER_ADMIN"
        );
      }
    }

    // Check historical immutable records referencing this admin user
    const [mktRef, legacyRef, crRef, priceRef, holidayRef, disputeRef, ownerRef, venueRef] =
      await Promise.all([
        db
          .select({ id: marketplaceBookings.id })
          .from(marketplaceBookings)
          .where(
            or(
              eq(marketplaceBookings.createdByAdminId, id),
              eq(marketplaceBookings.approvedByAdminId, id),
              eq(marketplaceBookings.checkedInByAdminId, id),
              eq(marketplaceBookings.collectedByAdminId, id)
            )
          )
          .limit(1),
        db
          .select({ id: bookings.id })
          .from(bookings)
          .where(eq(bookings.createdByAdminId, id))
          .limit(1),
        db
          .select({ id: changeRequests.id })
          .from(changeRequests)
          .where(
            or(
              eq(changeRequests.requestedByAdminId, id),
              eq(changeRequests.reviewedBySuperAdminId, id)
            )
          )
          .limit(1),
        db
          .select({ id: pricingHistory.id })
          .from(pricingHistory)
          .where(eq(pricingHistory.actorAdminId, id))
          .limit(1),
        db
          .select({ id: venueHolidays.id })
          .from(venueHolidays)
          .where(eq(venueHolidays.createdByAdminId, id))
          .limit(1),
        db
          .select({ id: disputes.id })
          .from(disputes)
          .where(eq(disputes.resolvedBySuperAdminId, id))
          .limit(1),
        db
          .select({ id: owners.id })
          .from(owners)
          .where(
            or(
              eq(owners.adminUserId, id),
              eq(owners.createdBySuperAdminId, id)
            )
          )
          .limit(1),
        db
          .select({ id: venues.id })
          .from(venues)
          .where(eq(venues.createdBySuperAdminId, id))
          .limit(1),
      ]);

    const hasHistory =
      mktRef.length > 0 ||
      legacyRef.length > 0 ||
      crRef.length > 0 ||
      priceRef.length > 0 ||
      holidayRef.length > 0 ||
      disputeRef.length > 0 ||
      ownerRef.length > 0 ||
      venueRef.length > 0;

    if (hasHistory) {
      throw new AppError(
        "This account has historical bookings or audit records and cannot be permanently deleted. Disable it instead to revoke access immediately.",
        409,
        "HAS_HISTORICAL_RECORDS"
      );
    }

    await db.transaction(async (tx) => {
      await tx
        .update(systemSettings)
        .set({ updatedByAdminId: null })
        .where(eq(systemSettings.updatedByAdminId, id));
      await tx
        .update(platformPolicies)
        .set({ updatedByAdminId: null })
        .where(eq(platformPolicies.updatedByAdminId, id));
      await tx
        .delete(sessions)
        .where(and(eq(sessions.subjectType, "ADMIN"), eq(sessions.subjectId, id)));
      await tx
        .delete(deviceTokens)
        .where(and(eq(deviceTokens.subjectType, "ADMIN"), eq(deviceTokens.subjectId, id)));
      // role_assignments cascades automatically on adminUsers delete
      await tx.delete(adminUsers).where(eq(adminUsers.id, id));
    });

    await writeAuditLog(db, {
      actorType: "ADMIN",
      actorId: admin.id,
      actorLabel: `${admin.name} (${admin.role})`,
      action: "STAFF_DELETED",
      entityType: "admin_user",
      entityId: id,
      beforeJson: { email: target.email, name: target.name, role: target.role },
      ip: getClientIp(req),
    });

    return NextResponse.json({ deleted: true });
  } catch (err) {
    return jsonError(err);
  }
}
