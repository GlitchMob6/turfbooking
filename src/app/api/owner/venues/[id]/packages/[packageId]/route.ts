import { NextResponse } from "next/server";
import { and, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { auditLogs, packageResources, packages, resources } from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertOwnerOrSuperAdminForVenue } from "@/lib/marketplace/permissions";

const patchPackageSchema = z.object({
  code: z.string().trim().toUpperCase().min(2).max(40).optional(),
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().trim().max(240).optional(),
  isWholeVenue: z.boolean().optional(),
  bundleMultiplier: z.number().min(0.5).max(3).optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
  resourceIds: z.array(z.string().uuid()).optional(),
});

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ id: string; packageId: string }> }
) {
  try {
    const { id, packageId } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    await assertOwnerOrSuperAdminForVenue(db, actor, id);

    const body = patchPackageSchema.parse(await req.json());

    const result = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(packages)
        .where(and(eq(packages.id, packageId), eq(packages.venueId, id)))
        .for("update");
      if (!existing) {
        throw new AppError("Package not found for this venue.", 404, "NOT_FOUND");
      }

      if (body.code !== undefined && body.code !== existing.code) {
        const [conflict] = await tx
          .select({ id: packages.id })
          .from(packages)
          .where(
            and(
              eq(packages.venueId, id),
              eq(packages.code, body.code),
              ne(packages.id, packageId)
            )
          )
          .limit(1);
        if (conflict) {
          throw new AppError(
            `Package code "${body.code}" already exists in this venue.`,
            409,
            "PACKAGE_CODE_EXISTS"
          );
        }
      }

      const nextIsWholeVenue = body.isWholeVenue ?? existing.isWholeVenue;
      const shouldUpdateLinks =
        body.resourceIds !== undefined || body.isWholeVenue !== undefined;

      let nextResourceIds: string[];
      if (shouldUpdateLinks) {
        if (nextIsWholeVenue) {
          nextResourceIds = [];
        } else {
          const requestedIds =
            body.resourceIds !== undefined
              ? Array.from(new Set(body.resourceIds))
              : (
                  await tx
                    .select({ resourceId: packageResources.resourceId })
                    .from(packageResources)
                    .where(eq(packageResources.packageId, packageId))
                ).map((r) => r.resourceId);

          if (requestedIds.length === 0) {
            throw new AppError(
              "A non-whole-venue package must include at least one physical resource.",
              400,
              "VALIDATION_ERROR"
            );
          }

          const matched = await tx
            .select({ id: resources.id, venueId: resources.venueId })
            .from(resources)
            .where(inArray(resources.id, requestedIds));
          if (matched.length !== requestedIds.length) {
            throw new AppError(
              "One or more resources do not exist.",
              404,
              "NOT_FOUND"
            );
          }
          if (matched.some((r) => r.venueId !== id)) {
            throw new AppError(
              "Package cannot reference physical resources from another venue.",
              403,
              "TENANT_ACCESS_DENIED"
            );
          }
          nextResourceIds = requestedIds;
        }
      } else {
        const existingLinks = await tx
          .select({ resourceId: packageResources.resourceId })
          .from(packageResources)
          .where(eq(packageResources.packageId, packageId));
        nextResourceIds = existingLinks.map((r) => r.resourceId);
      }

      const updates: Partial<typeof packages.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (body.code !== undefined) updates.code = body.code;
      if (body.name !== undefined) updates.name = body.name;
      if (body.description !== undefined) updates.description = body.description;
      if (body.isWholeVenue !== undefined) updates.isWholeVenue = body.isWholeVenue;
      if (body.bundleMultiplier !== undefined) {
        updates.bundleMultiplier = body.bundleMultiplier.toFixed(2);
      }
      if (body.isActive !== undefined) updates.isActive = body.isActive;
      if (body.sortOrder !== undefined) updates.sortOrder = body.sortOrder;

      const [saved] = await tx
        .update(packages)
        .set(updates)
        .where(and(eq(packages.id, packageId), eq(packages.venueId, id)))
        .returning();

      if (shouldUpdateLinks) {
        await tx
          .delete(packageResources)
          .where(eq(packageResources.packageId, packageId));
        if (!nextIsWholeVenue && nextResourceIds.length > 0) {
          await tx.insert(packageResources).values(
            nextResourceIds.map((resourceId) => ({
              packageId,
              resourceId,
            }))
          );
        }
      }

      await tx.insert(auditLogs).values({
        actorType: "ADMIN",
        actorId: actor.id,
        actorLabel: `${actor.name} (${actor.role})`,
        action: "PACKAGE_UPDATED",
        entityType: "VENUE",
        entityId: id,
        beforeJson: {
          packageId,
          code: existing.code,
          name: existing.name,
          isWholeVenue: existing.isWholeVenue,
          isActive: existing.isActive,
        },
        afterJson: {
          packageId,
          code: saved!.code,
          name: saved!.name,
          isWholeVenue: saved!.isWholeVenue,
          isActive: saved!.isActive,
          resourceIds: nextResourceIds,
        },
      });

      return { package: saved!, resourceIds: nextResourceIds };
    });

    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
