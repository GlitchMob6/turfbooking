import { NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { venueSchedules } from "@/db/schema";
import { jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertOwnerOrSuperAdminForVenue } from "@/lib/marketplace/permissions";

const scheduleSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6).nullable().default(null),
  openMinuteOfDay: z.number().int().min(0).max(1410),
  totalOperatingMinutes: z.number().int().min(60).max(1440),
  isClosed: z.boolean().default(false),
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
      .from(venueSchedules)
      .where(eq(venueSchedules.venueId, id));
    return NextResponse.json({ items });
  } catch (err) {
    return jsonError(err);
  }
}

export async function PUT(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    await assertOwnerOrSuperAdminForVenue(db, actor, id);

    const body = scheduleSchema.parse(await req.json());
    const now = new Date();

    const saved = await db.transaction(async (tx) => {
      const cond =
        body.dayOfWeek === null
          ? and(eq(venueSchedules.venueId, id), isNull(venueSchedules.dayOfWeek))
          : and(
              eq(venueSchedules.venueId, id),
              eq(venueSchedules.dayOfWeek, body.dayOfWeek)
            );
      const [existing] = await tx.select().from(venueSchedules).where(cond);
      if (existing) {
        const [updated] = await tx
          .update(venueSchedules)
          .set({
            openMinuteOfDay: body.openMinuteOfDay,
            totalOperatingMinutes: body.totalOperatingMinutes,
            isClosed: body.isClosed,
            updatedAt: now,
          })
          .where(eq(venueSchedules.id, existing.id))
          .returning();
        return updated!;
      }

      const [inserted] = await tx
        .insert(venueSchedules)
        .values({
          venueId: id,
          dayOfWeek: body.dayOfWeek,
          openMinuteOfDay: body.openMinuteOfDay,
          totalOperatingMinutes: body.totalOperatingMinutes,
          isClosed: body.isClosed,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      return inserted!;
    });

    return NextResponse.json({ schedule: saved });
  } catch (err) {
    return jsonError(err);
  }
}
