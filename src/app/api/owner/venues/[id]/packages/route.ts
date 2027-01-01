import { NextResponse } from "next/server";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { packageResources, packages } from "@/db/schema";
import { jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertOwnerOrSuperAdminForVenue } from "@/lib/marketplace/permissions";
import { createVenuePackage } from "@/lib/marketplace/venue-service";

const createPkgSchema = z.object({
  code: z.string().trim().toUpperCase().min(2).max(40),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(240).optional(),
  isWholeVenue: z.boolean().default(false),
  bundleMultiplier: z.number().min(0.5).max(3).default(1.0),
  resourceIds: z.array(z.string().uuid()).default([]),
});

export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    await assertOwnerOrSuperAdminForVenue(db, actor, id);
    const items = await db
      .select()
      .from(packages)
      .where(eq(packages.venueId, id));

    const pkgIds = items.map((p) => p.id);
    const links =
      pkgIds.length > 0
        ? await db
            .select({
              packageId: packageResources.packageId,
              resourceId: packageResources.resourceId,
            })
            .from(packageResources)
            .where(inArray(packageResources.packageId, pkgIds))
        : [];
    const resourceIdsByPkg = new Map<string, string[]>();
    for (const link of links) {
      const arr = resourceIdsByPkg.get(link.packageId) ?? [];
      arr.push(link.resourceId);
      resourceIdsByPkg.set(link.packageId, arr);
    }

    return NextResponse.json({
      items: items.map((p) => ({
        ...p,
        resourceIds: resourceIdsByPkg.get(p.id) ?? [],
      })),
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
    const body = createPkgSchema.parse(await req.json());

    const pkg = await createVenuePackage(db, actor, {
      venueId: id,
      code: body.code,
      name: body.name,
      description: body.description,
      isWholeVenue: body.isWholeVenue,
      bundleMultiplier: body.bundleMultiplier.toFixed(2),
      resourceIds: body.resourceIds,
    });
    return NextResponse.json({ package: pkg }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
