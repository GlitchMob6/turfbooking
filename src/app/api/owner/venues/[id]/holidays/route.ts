import { NextResponse } from "next/server";
import { and, asc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { auditLogs, venueHolidays, venues } from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertVenuePermission } from "@/lib/marketplace/permissions";
import { venueLocalMinuteToUtc } from "@/lib/marketplace/timezone";

const isoDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be formatted as YYYY-MM-DD.")
  .refine((value) => {
    const [y, m, d] = value.split("-").map(Number);
    const dt = new Date(Date.UTC(y!, m! - 1, d!));
    return (
      dt.getUTCFullYear() === y &&
      dt.getUTCMonth() === m! - 1 &&
      dt.getUTCDate() === d
    );
  }, "Invalid calendar date.");

const createHolidaySchema = z.object({
  holidayDate: isoDateSchema,
  reason: z.string().trim().min(2).max(160),
  isFullDay: z.boolean().default(true),
  startAt: z.string().datetime().optional(),
  endAt: z.string().datetime().optional(),
  startMinute: z.number().int().min(0).max(1439).optional(),
  endMinute: z.number().int().min(1).max(2880).optional(),
});

const deleteBodySchema = z
  .object({
    holidayId: z.string().uuid().optional(),
  })
  .optional();

function clampLimit(raw: string | null, fallback = 50): number {
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(100, Math.floor(n)));
}

export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    await assertVenuePermission(db, actor, id, "schedules.manage");

    const url = new URL(req.url);
    const from = url.searchParams.get("from")?.trim() || null;
    const to = url.searchParams.get("to")?.trim() || null;
    const limit = clampLimit(url.searchParams.get("limit"), 50);

    const conditions = [eq(venueHolidays.venueId, id)];
    if (from) {
      isoDateSchema.parse(from);
      conditions.push(gte(venueHolidays.holidayDate, from));
    }
    if (to) {
      isoDateSchema.parse(to);
      conditions.push(lte(venueHolidays.holidayDate, to));
    }

    const items = await db
      .select()
      .from(venueHolidays)
      .where(and(...conditions))
      .orderBy(asc(venueHolidays.holidayDate), asc(venueHolidays.startAt))
      .limit(limit);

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
    await assertVenuePermission(db, actor, id, "schedules.manage");

    const body = createHolidaySchema.parse(await req.json());
    const [venue] = await db
      .select({ id: venues.id, timezone: venues.timezone })
      .from(venues)
      .where(eq(venues.id, id));
    if (!venue) {
      throw new AppError("Venue not found.", 404, "NOT_FOUND");
    }

    let startAt: Date | null = null;
    let endAt: Date | null = null;

    if (!body.isFullDay) {
      const hasIso = body.startAt !== undefined || body.endAt !== undefined;
      const hasMinutes =
        body.startMinute !== undefined || body.endMinute !== undefined;

      if (hasIso && hasMinutes) {
        throw new AppError(
          "Provide either startAt/endAt timestamps or startMinute/endMinute, not both.",
          400,
          "VALIDATION_ERROR"
        );
      }

      if (hasIso) {
        if (!body.startAt || !body.endAt) {
          throw new AppError(
            "Both startAt and endAt are required for a partial-day block.",
            400,
            "VALIDATION_ERROR"
          );
        }
        startAt = new Date(body.startAt);
        endAt = new Date(body.endAt);
      } else if (hasMinutes) {
        if (body.startMinute === undefined || body.endMinute === undefined) {
          throw new AppError(
            "Both startMinute and endMinute are required for a partial-day block.",
            400,
            "VALIDATION_ERROR"
          );
        }
        if (body.startMinute >= body.endMinute) {
          throw new AppError(
            "startMinute must be strictly less than endMinute.",
            400,
            "VALIDATION_ERROR"
          );
        }
        startAt = venueLocalMinuteToUtc(
          body.holidayDate,
          body.startMinute,
          venue.timezone
        );
        endAt = venueLocalMinuteToUtc(
          body.holidayDate,
          body.endMinute,
          venue.timezone
        );
      } else {
        throw new AppError(
          "Partial-day closures require startAt/endAt or startMinute/endMinute.",
          400,
          "VALIDATION_ERROR"
        );
      }

      if (startAt.getTime() >= endAt.getTime()) {
        throw new AppError(
          "Block start time must be strictly before end time.",
          400,
          "VALIDATION_ERROR"
        );
      }
    }

    const created = await db.transaction(async (tx) => {
      const [holiday] = await tx
        .insert(venueHolidays)
        .values({
          venueId: id,
          holidayDate: body.holidayDate,
          reason: body.reason,
          isFullDay: body.isFullDay,
          startAt,
          endAt,
          createdByAdminId: actor.id,
        })
        .returning();

      await tx.insert(auditLogs).values({
        actorType: "ADMIN",
        actorId: actor.id,
        actorLabel: `${actor.name} (${actor.role})`,
        action: "VENUE_HOLIDAY_CREATED",
        entityType: "VENUE",
        entityId: id,
        afterJson: {
          holidayId: holiday!.id,
          holidayDate: holiday!.holidayDate,
          isFullDay: holiday!.isFullDay,
          startAt: holiday!.startAt?.toISOString() ?? null,
          endAt: holiday!.endAt?.toISOString() ?? null,
          reason: holiday!.reason,
        },
      });

      return holiday!;
    });

    return NextResponse.json({ holiday: created }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}

export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    await assertVenuePermission(db, actor, id, "schedules.manage");

    const url = new URL(req.url);
    const queryHolidayId = url.searchParams.get("holidayId")?.trim() || null;
    const rawText = await req.text();
    const parsedBody = rawText.trim()
      ? deleteBodySchema.parse(JSON.parse(rawText))
      : undefined;
    const holidayId = parsedBody?.holidayId || queryHolidayId;

    if (!holidayId || !z.string().uuid().safeParse(holidayId).success) {
      throw new AppError(
        "A valid holidayId UUID is required.",
        400,
        "VALIDATION_ERROR"
      );
    }

    await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(venueHolidays)
        .where(
          and(eq(venueHolidays.id, holidayId), eq(venueHolidays.venueId, id))
        );
      if (!existing) {
        throw new AppError("Holiday not found for this venue.", 404, "NOT_FOUND");
      }

      await tx
        .delete(venueHolidays)
        .where(
          and(eq(venueHolidays.id, holidayId), eq(venueHolidays.venueId, id))
        );

      await tx.insert(auditLogs).values({
        actorType: "ADMIN",
        actorId: actor.id,
        actorLabel: `${actor.name} (${actor.role})`,
        action: "VENUE_HOLIDAY_DELETED",
        entityType: "VENUE",
        entityId: id,
        beforeJson: {
          holidayId: existing.id,
          holidayDate: existing.holidayDate,
          isFullDay: existing.isFullDay,
          reason: existing.reason,
        },
      });
    });

    return NextResponse.json({ deleted: true, id: holidayId });
  } catch (err) {
    return jsonError(err);
  }
}
