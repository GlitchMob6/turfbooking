import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { adminUsers, sessions } from "@/db/schema";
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
