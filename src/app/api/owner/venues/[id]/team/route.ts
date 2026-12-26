import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { adminUsers, auditLogs, roleAssignments, venues } from "@/db/schema";
import { hashPassword } from "@/lib/crypto";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import {
  assertVenuePermission,
  MANAGER_PERMISSIONS,
  STAFF_PERMISSIONS,
} from "@/lib/marketplace/permissions";

const assignSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  name: z.string().trim().min(2).max(80),
  password: z.string().min(10).max(128).optional(),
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

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    await assertVenuePermission(db, actor, id, "staff.manage");

    const body = assignSchema.parse(await req.json());
    const allowed: readonly string[] =
      body.role === "MANAGER" ? MANAGER_PERMISSIONS : STAFF_PERMISSIONS;
    const sanitizedPerms = body.permissions.filter((p) => allowed.includes(p));

    const [venue] = await db
      .select({ ownerId: venues.ownerId })
      .from(venues)
      .where(eq(venues.id, id));
    if (!venue) throw new AppError("Venue not found.", 404, "NOT_FOUND");

    let [account] = await db
      .select()
      .from(adminUsers)
      .where(eq(adminUsers.email, body.email));

    if (!account) {
      if (!body.password) {
        throw new AppError(
          "Password is required when creating a new team account.",
          400,
          "VALIDATION_ERROR"
        );
      }
      [account] = await db
        .insert(adminUsers)
        .values({
          email: body.email,
          name: body.name,
          role: body.role,
          passwordHash: hashPassword(body.password),
        })
        .returning();
    }

    const [assignment] = await db
      .insert(roleAssignments)
      .values({
        adminUserId: account!.id,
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
        email: body.email,
        role: body.role,
        permissions: sanitizedPerms,
      },
    });

    return NextResponse.json({ assignment }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
