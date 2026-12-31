import { NextResponse } from "next/server";
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { adminUsers, auditLogs, roleAssignments, venues } from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import {
  assertSuperAdmin,
  assertVenuePermission,
  MANAGER_PERMISSIONS,
  STAFF_PERMISSIONS,
} from "@/lib/marketplace/permissions";

const assignSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  role: z.enum(["MANAGER", "STAFF"]),
  permissions: z.array(z.string()).default([]),
});

export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    await assertVenuePermission(db, actor, id, "staff.manage");

    const rows = await db
      .select({
        assignmentId: roleAssignments.id,
        adminUserId: roleAssignments.adminUserId,
        role: roleAssignments.role,
        permissions: roleAssignments.permissions,
        isActive: roleAssignments.isActive,
        name: adminUsers.name,
        email: adminUsers.email,
      })
      .from(roleAssignments)
      .innerJoin(adminUsers, eq(roleAssignments.adminUserId, adminUsers.id))
      .where(eq(roleAssignments.venueId, id));

    return NextResponse.json({
      items: rows,
      availableManagerPermissions: MANAGER_PERMISSIONS,
      availableStaffPermissions: STAFF_PERMISSIONS,
    });
  } catch (err) {
    return jsonError(err);
  }
}

/**
 * Centralized venue team assignment (Super Admin ONLY).
 * - Owners, Managers (even with staff.manage), and Staff receive 403.
 * - Account creation and password provisioning are intentionally forbidden here;
 *   Super Admin must provision accounts first via /api/admin/staff.
 * - Refuses binding SUPER_ADMIN, OWNER, inactive accounts, mismatched roles, or
 *   accounts actively assigned to another owner.
 */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    assertSuperAdmin(actor);

    const body = assignSchema.parse(await req.json());
    const allowed: readonly string[] =
      body.role === "MANAGER" ? MANAGER_PERMISSIONS : STAFF_PERMISSIONS;
    const sanitizedPerms = Array.from(
      new Set(body.permissions.filter((p) => allowed.includes(p)))
    );

    const [venue] = await db
      .select({ id: venues.id, ownerId: venues.ownerId })
      .from(venues)
      .where(eq(venues.id, id));
    if (!venue) throw new AppError("Venue not found.", 404, "NOT_FOUND");

    const [account] = await db
      .select({
        id: adminUsers.id,
        email: adminUsers.email,
        name: adminUsers.name,
        role: adminUsers.role,
        isActive: adminUsers.isActive,
      })
      .from(adminUsers)
      .where(eq(adminUsers.email, body.email));

    if (!account) {
      throw new AppError(
        "No provisioned account found for this email. Create the account via Super Admin Staff management first.",
        404,
        "NOT_FOUND"
      );
    }

    if (!account.isActive) {
      throw new AppError(
        "Cannot assign a deactivated account to a venue.",
        409,
        "ACCOUNT_INACTIVE"
      );
    }

    if (account.role === "SUPER_ADMIN" || account.role === "OWNER") {
      throw new AppError(
        "SUPER_ADMIN and OWNER accounts cannot be bound as venue team members.",
        403,
        "FORBIDDEN_ROLE_BINDING"
      );
    }

    if (account.role !== body.role) {
      throw new AppError(
        `Account role (${account.role}) does not match requested team role (${body.role}).`,
        409,
        "ROLE_MISMATCH"
      );
    }

    // Refuse binding an account actively assigned to a different owner
    const [crossOwner] = await db
      .select({ id: roleAssignments.id, ownerId: roleAssignments.ownerId })
      .from(roleAssignments)
      .where(
        and(
          eq(roleAssignments.adminUserId, account.id),
          eq(roleAssignments.isActive, true),
          ne(roleAssignments.ownerId, venue.ownerId)
        )
      )
      .limit(1);

    if (crossOwner) {
      throw new AppError(
        "This account is already assigned to a different owner and cannot be bound cross-owner.",
        403,
        "CROSS_OWNER_BINDING"
      );
    }

    const [existingAssignment] = await db
      .select({ id: roleAssignments.id })
      .from(roleAssignments)
      .where(
        and(
          eq(roleAssignments.adminUserId, account.id),
          eq(roleAssignments.venueId, id)
        )
      )
      .limit(1);

    if (existingAssignment) {
      throw new AppError(
        "This account is already assigned to this venue.",
        409,
        "ALREADY_ASSIGNED"
      );
    }

    const [assignment] = await db
      .insert(roleAssignments)
      .values({
        adminUserId: account.id,
        ownerId: venue.ownerId,
        venueId: id,
        role: body.role,
        permissions: sanitizedPerms,
        assignedByAdminId: actor.id,
      })
      .returning();

    await db.insert(auditLogs).values({
      actorType: "ADMIN",
      actorId: actor.id,
      actorLabel: actor.name,
      action: "TEAM_MEMBER_ASSIGNED",
      entityType: "VENUE",
      entityId: id,
      afterJson: {
        adminUserId: account.id,
        role: body.role,
        permissions: sanitizedPerms,
      },
    });

    return NextResponse.json({ assignment }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
