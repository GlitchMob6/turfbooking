import { NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { auditLogs, venueSchedules, venues } from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertVenuePermission } from "@/lib/marketplace/permissions";

const scheduleSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6).nullable().default(null),
  openMinuteOfDay: z.number().int().min(0).max(1439),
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
    await assertVenuePermission(db, actor, id, "schedules.manage");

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
    await assertVenuePermission(db, actor, id, "schedules.manage");

    const body = scheduleSchema.parse(await req.json());
    const now = new Date();

    const saved = await db.transaction(async (tx) => {
      // Lock order: parent venues row FOR UPDATE first (shared with PATCH /api/admin/venues/[id])
      // to serialize slotStepMinutes changes and dayOfWeek=null schedule upserts.
      const [venue] = await tx
        .select({ id: venues.id, slotStepMinutes: venues.slotStepMinutes })
        .from(venues)
        .where(eq(venues.id, id))
        .for("update");
      if (!venue) {
        throw new AppError("Venue not found.", 404, "NOT_FOUND");
      }

      if (
        !body.isClosed &&
        body.totalOperatingMinutes % venue.slotStepMinutes !== 0
      ) {
        throw new AppError(
          `totalOperatingMinutes must be a multiple of the venue's slotStepMinutes (${venue.slotStepMinutes}).`,
          400,
          "VALIDATION_ERROR"
        );
      }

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

        await tx.insert(auditLogs).values({
          actorType: "ADMIN",
          actorId: actor.id,
          actorLabel: actor.role,
          action: "VENUE_SCHEDULE_UPDATED",
          entityType: "VENUE",
          entityId: id,
          beforeJson: {
            dayOfWeek: existing.dayOfWeek,
            openMinuteOfDay: existing.openMinuteOfDay,
            totalOperatingMinutes: existing.totalOperatingMinutes,
            isClosed: existing.isClosed,
          },
          afterJson: {
            dayOfWeek: updated!.dayOfWeek,
            openMinuteOfDay: updated!.openMinuteOfDay,
            totalOperatingMinutes: updated!.totalOperatingMinutes,
            isClosed: updated!.isClosed,
          },
          createdAt: now,
        });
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

      await tx.insert(auditLogs).values({
        actorType: "ADMIN",
        actorId: actor.id,
        actorLabel: actor.role,
        action: "VENUE_SCHEDULE_CREATED",
        entityType: "VENUE",
        entityId: id,
        afterJson: {
          dayOfWeek: inserted!.dayOfWeek,
          openMinuteOfDay: inserted!.openMinuteOfDay,
          totalOperatingMinutes: inserted!.totalOperatingMinutes,
          isClosed: inserted!.isClosed,
        },
        createdAt: now,
      });
      return inserted!;
    });

    return NextResponse.json({ schedule: saved });
  } catch (err) {
    return jsonError(err);
  }
}
