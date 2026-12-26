import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { auditLogs, platformPolicies } from "@/db/schema";
import { jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertSuperAdmin } from "@/lib/marketplace/permissions";

const updateSchema = z.object({
  updates: z.array(
    z.object({
      key: z.string().min(2).max(80),
      value: z.unknown(),
    })
  ),
});

export async function GET(req: Request) {
  try {
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    assertSuperAdmin(actor);
    const items = await db.select().from(platformPolicies);
    return NextResponse.json({ items });
  } catch (err) {
    return jsonError(err);
  }
}

export async function PUT(req: Request) {
  try {
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    assertSuperAdmin(actor);

    const body = updateSchema.parse(await req.json());
    const now = new Date();

    for (const entry of body.updates) {
      const [existing] = await db
        .select()
        .from(platformPolicies)
        .where(eq(platformPolicies.key, entry.key));

      if (existing) {
        await db
          .update(platformPolicies)
          .set({ value: entry.value, updatedByAdminId: actor.id, updatedAt: now })
          .where(eq(platformPolicies.key, entry.key));
      } else {
        await db.insert(platformPolicies).values({
          key: entry.key,
          value: entry.value,
          updatedByAdminId: actor.id,
          updatedAt: now,
        });
      }

      await db.insert(auditLogs).values({
        actorType: "ADMIN",
        actorId: actor.id,
        actorLabel: actor.name,
        action: "PLATFORM_POLICY_UPDATED",
        entityType: "PLATFORM_POLICY",
        entityId: entry.key,
        beforeJson: existing?.value ?? null,
        afterJson: entry.value,
        createdAt: now,
      });
    }

    const items = await db.select().from(platformPolicies);
    return NextResponse.json({ items });
  } catch (err) {
    return jsonError(err);
  }
}
