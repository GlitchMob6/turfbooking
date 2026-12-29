import { NextResponse } from "next/server";
import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { adminUsers, auditLogs, owners, venues } from "@/db/schema";
import { hashPassword } from "@/lib/crypto";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertSuperAdmin } from "@/lib/marketplace/permissions";
import { getOwnerCommissionBalance } from "@/lib/marketplace/receipts-disputes";
import { createOwnerAccount } from "@/lib/marketplace/venue-service";

const createOwnerSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  name: z.string().trim().min(2).max(80),
  password: z.string().min(10).max(128),
  businessName: z.string().trim().min(2).max(120),
  legalName: z.string().trim().max(120).optional(),
  commissionRateBps: z.number().int().min(0).max(3000).optional(),
});

export async function GET(req: Request) {
  try {
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    assertSuperAdmin(actor);

    const rows = await db
      .select({
        owner: owners,
        email: adminUsers.email,
        ownerName: adminUsers.name,
        isActive: adminUsers.isActive,
      })
      .from(owners)
      .leftJoin(adminUsers, eq(owners.adminUserId, adminUsers.id))
      .orderBy(desc(owners.createdAt));

    const venueCounts = await db
      .select({
        ownerId: venues.ownerId,
        count: sql<number>`count(*)::int`,
      })
      .from(venues)
      .groupBy(venues.ownerId);
    const countMap = new Map(venueCounts.map((r) => [r.ownerId, Number(r.count)]));

    const items = await Promise.all(
      rows.map(async ({ owner: o, email, ownerName, isActive }) => {
        const balance = await getOwnerCommissionBalance(db, actor, o.id);
        return {
          ...o,
          email: email ?? "",
          ownerName: ownerName ?? "",
          isActive: Boolean(isActive),
          venueCount: countMap.get(o.id) ?? 0,
          commissionBalance: balance,
        };
      })
    );

    return NextResponse.json({ items });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: Request) {
  try {
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    assertSuperAdmin(actor);

    const body = createOwnerSchema.parse(await req.json());
    const [existingEmail] = await db
      .select({ id: adminUsers.id })
      .from(adminUsers)
      .where(eq(adminUsers.email, body.email));
    if (existingEmail) {
      throw new AppError("An account with this email already exists.", 409, "EMAIL_EXISTS");
    }

    const [adminUser] = await db
      .insert(adminUsers)
      .values({
        email: body.email,
        name: body.name,
        role: "OWNER",
        passwordHash: hashPassword(body.password),
      })
      .returning();

    if (!adminUser) {
      throw new AppError("Failed to create owner login account.", 500, "INTERNAL_ERROR");
    }

    const owner = await createOwnerAccount(db, actor, {
      adminUserId: adminUser.id,
      businessName: body.businessName,
      legalName: body.legalName,
      commissionRateBps: body.commissionRateBps ?? 200,
    });

    await db.insert(auditLogs).values({
      actorType: "ADMIN",
      actorId: actor.id,
      actorLabel: actor.name,
      action: "OWNER_CREATED",
      entityType: "OWNER",
      entityId: owner.id,
      afterJson: { email: body.email, businessName: body.businessName },
    });

    return NextResponse.json({ owner }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
