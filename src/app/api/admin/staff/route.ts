import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { adminUsers, roleAssignments, venues } from "@/db/schema";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { staffCreateSchema } from "@/lib/validation";
import { hashPassword } from "@/lib/crypto";
import { writeAuditLog } from "@/lib/audit";
import {
  MANAGER_PERMISSIONS,
  STAFF_PERMISSIONS,
} from "@/lib/marketplace/permissions";
import { getClientIp } from "@/lib/utils";
import { AppError, assertSameOrigin, jsonError } from "@/lib/http";

export async function GET() {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) throw new AppError("Unauthorized", 401, "UNAUTHORIZED");
    if (admin.role !== "SUPER_ADMIN") {
      throw new AppError("Only Super Admin can manage staff.", 403, "FORBIDDEN");
    }

    const db = await getDb();
    const [rows, assignments, allVenues] = await Promise.all([
      db
        .select({
          id: adminUsers.id,
          email: adminUsers.email,
          phoneE164: adminUsers.phoneE164,
          name: adminUsers.name,
          role: adminUsers.role,
          isActive: adminUsers.isActive,
          hasTotp: adminUsers.totpSecret,
          createdAt: adminUsers.createdAt,
        })
        .from(adminUsers)
        .orderBy(asc(adminUsers.createdAt)),
      db
        .select({
          adminUserId: roleAssignments.adminUserId,
          venueId: roleAssignments.venueId,
          venueName: venues.name,
        })
        .from(roleAssignments)
        .innerJoin(venues, eq(roleAssignments.venueId, venues.id))
        .where(eq(roleAssignments.isActive, true)),
      db
        .select({ id: venues.id, name: venues.name, city: venues.city })
        .from(venues)
        .orderBy(asc(venues.name)),
    ]);

    const venuesByAdmin = new Map<string, Array<{ venueId: string; venueName: string }>>();
    for (const a of assignments) {
      if (!a.venueId) continue;
      const list = venuesByAdmin.get(a.adminUserId) ?? [];
      list.push({ venueId: a.venueId, venueName: a.venueName });
      venuesByAdmin.set(a.adminUserId, list);
    }

    return NextResponse.json({
      staff: rows.map((r) => ({
        ...r,
        hasTotp: Boolean(r.hasTotp),
        assignedVenues: venuesByAdmin.get(r.id) ?? [],
      })),
      venues: allVenues,
    });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const admin = await getCurrentAdmin();
    if (!admin) throw new AppError("Unauthorized", 401, "UNAUTHORIZED");
    if (admin.role !== "SUPER_ADMIN") {
      throw new AppError("Only Super Admin can create staff accounts.", 403, "FORBIDDEN");
    }

    const body = staffCreateSchema.parse(await req.json());
    const db = await getDb();

    const [exists] = await db
      .select({ id: adminUsers.id })
      .from(adminUsers)
      .where(eq(adminUsers.email, body.email));
    if (exists) {
      throw new AppError("An account with this email already exists.", 409, "EMAIL_EXISTS");
    }

    let venueRow: { id: string; ownerId: string; name: string } | null = null;
    if (body.venueId) {
      const [v] = await db
        .select({ id: venues.id, ownerId: venues.ownerId, name: venues.name })
        .from(venues)
        .where(eq(venues.id, body.venueId));
      if (!v) {
        throw new AppError("Selected venue not found.", 404, "NOT_FOUND");
      }
      venueRow = v;
    }

    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(adminUsers)
        .values({
          email: body.email,
          name: body.name,
          phoneE164: body.phoneE164 || null,
          role: body.role,
          passwordHash: hashPassword(body.password),
        })
        .returning({
          id: adminUsers.id,
          email: adminUsers.email,
          name: adminUsers.name,
          role: adminUsers.role,
          isActive: adminUsers.isActive,
          createdAt: adminUsers.createdAt,
        });

      if (venueRow && (body.role === "STAFF" || body.role === "MANAGER")) {
        // Approved Decision #2: bookings.approve is explicit opt-in for STAFF (default OFF).
        const allowedPerms: readonly string[] =
          body.role === "MANAGER" ? MANAGER_PERMISSIONS : STAFF_PERMISSIONS;
        const defaultPerms =
          body.role === "MANAGER"
            ? [...MANAGER_PERMISSIONS]
            : STAFF_PERMISSIONS.filter((p) => p !== "bookings.approve");
        const sanitizedPerms =
          body.permissions && body.permissions.length > 0
            ? Array.from(
                new Set(body.permissions.filter((p) => allowedPerms.includes(p)))
              )
            : [];
        await tx.insert(roleAssignments).values({
          adminUserId: row!.id,
          ownerId: venueRow.ownerId,
          venueId: venueRow.id,
          role: body.role,
          permissions:
            sanitizedPerms.length > 0 ? sanitizedPerms : defaultPerms,
          isActive: true,
          assignedByAdminId: admin.id,
        });
      }

      return row!;
    });

    await writeAuditLog(db, {
      actorType: "ADMIN",
      actorId: admin.id,
      actorLabel: `${admin.name} (${admin.role})`,
      action: "STAFF_CREATED",
      entityType: "admin_user",
      entityId: created.id,
      afterJson: {
        email: body.email,
        name: body.name,
        role: body.role,
        venueId: venueRow?.id ?? null,
      },
      ip: getClientIp(req),
    });

    return NextResponse.json({ staff: created }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
