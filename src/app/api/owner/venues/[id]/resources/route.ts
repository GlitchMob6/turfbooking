import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { resources, sports } from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertOwnerOrSuperAdminForVenue } from "@/lib/marketplace/permissions";
import { createVenueResource } from "@/lib/marketplace/venue-service";

const createResourceSchema = z.object({
  sportSlug: z.string().trim().toLowerCase().default("cricket"),
  code: z.string().trim().toUpperCase().min(1).max(20),
  name: z.string().trim().min(2).max(80),
  resourceType: z.string().trim().max(32).default("GROUND"),
  surfaceType: z.string().trim().max(80).optional(),
  dimensions: z.string().trim().max(80).optional(),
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
      .from(resources)
      .where(eq(resources.venueId, id));
    return NextResponse.json({ items });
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
    const body = createResourceSchema.parse(await req.json());

    const [sport] = await db
      .select()
      .from(sports)
      .where(eq(sports.slug, body.sportSlug));
    if (!sport) {
      throw new AppError("Sport not found.", 404, "NOT_FOUND");
    }

    const resource = await createVenueResource(db, actor, {
      venueId: id,
      sportId: sport.id,
      code: body.code,
      name: body.name,
      resourceType: body.resourceType,
      surfaceType: body.surfaceType,
      dimensions: body.dimensions,
    });
    return NextResponse.json({ resource }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
