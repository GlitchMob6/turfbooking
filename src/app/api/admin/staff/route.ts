import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { adminUsers } from "@/db/schema";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { staffCreateSchema } from "@/lib/validation";
import { hashPassword } from "@/lib/crypto";
import { writeAuditLog } from "@/lib/audit";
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
    const rows = await db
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
      .orderBy(asc(adminUsers.createdAt));

    return NextResponse.json({
      staff: rows.map((r) => ({
        ...r,
        hasTotp: Boolean(r.hasTotp),
      })),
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

    const [created] = await db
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

    await writeAuditLog(db, {
      actorType: "ADMIN",
      actorId: admin.id,
      actorLabel: `${admin.name} (${admin.role})`,
      action: "STAFF_CREATED",
      entityType: "admin_user",
      entityId: created!.id,
      afterJson: { email: body.email, name: body.name, role: body.role },
      ip: getClientIp(req),
    });

    return NextResponse.json({ staff: created }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
