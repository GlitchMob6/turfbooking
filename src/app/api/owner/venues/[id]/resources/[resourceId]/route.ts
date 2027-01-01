import { NextResponse } from "next/server";
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { auditLogs, resources } from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertOwnerOrSuperAdminForVenue } from "@/lib/marketplace/permissions";

const patchResourceSchema = z.object({
  code: z.string().trim().toUpperCase().min(1).max(20).optional(),
  name: z.string().trim().min(2).max(80).optional(),
  resourceType: z.string().trim().min(1).max(32).optional(),
  surfaceType: z.string().trim().max(80).optional(),
  dimensions: z.string().trim().max(80).optional(),
  amenities: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ id: string; resourceId: string }> }
) {
  try {
    const { id, resourceId } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    await assertOwnerOrSuperAdminForVenue(db, actor, id);

    const body = patchResourceSchema.parse(await req.json());

    const updated = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(resources)
        .where(and(eq(resources.id, resourceId), eq(resources.venueId, id)))
        .for("update");
      if (!existing) {
        throw new AppError("Resource not found for this venue.", 404, "NOT_FOUND");
      }

      if (body.code !== undefined && body.code !== existing.code) {
        const [conflict] = await tx
          .select({ id: resources.id })
          .from(resources)
          .where(
            and(
              eq(resources.venueId, id),
              eq(resources.code, body.code),
              ne(resources.id, resourceId)
            )
          )
          .limit(1);
        if (conflict) {
          throw new AppError(
            `Resource code "${body.code}" already exists in this venue.`,
            409,
            "RESOURCE_CODE_EXISTS"
          );
        }
      }

      const updates: Partial<typeof resources.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (body.code !== undefined) updates.code = body.code;
      if (body.name !== undefined) updates.name = body.name;
      if (body.resourceType !== undefined) updates.resourceType = body.resourceType;
      if (body.surfaceType !== undefined) updates.surfaceType = body.surfaceType;
      if (body.dimensions !== undefined) updates.dimensions = body.dimensions;
      if (body.amenities !== undefined) updates.amenities = body.amenities;
      if (body.isActive !== undefined) updates.isActive = body.isActive;
      if (body.sortOrder !== undefined) updates.sortOrder = body.sortOrder;

      const [saved] = await tx
        .update(resources)
        .set(updates)
        .where(and(eq(resources.id, resourceId), eq(resources.venueId, id)))
        .returning();

      await tx.insert(auditLogs).values({
        actorType: "ADMIN",
        actorId: actor.id,
        actorLabel: `${actor.name} (${actor.role})`,
        action: "RESOURCE_UPDATED",
        entityType: "VENUE",
        entityId: id,
        beforeJson: {
          resourceId,
          code: existing.code,
          name: existing.name,
          isActive: existing.isActive,
        },
        afterJson: {
          resourceId,
          code: saved!.code,
          name: saved!.name,
          isActive: saved!.isActive,
        },
      });

      return saved!;
    });

    return NextResponse.json({ resource: updated });
  } catch (err) {
    return jsonError(err);
  }
}
