import { NextResponse } from "next/server";
import { and, desc, eq, gt, isNull, lt } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import {
  packages,
  pricingHistory,
  resources,
  venuePricingRules,
  venues,
} from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertVenuePermission } from "@/lib/marketplace/permissions";

const ruleSchema = z.object({
  dayType: z.enum(["WEEKDAY", "WEEKEND"]),
  startMinute: z.number().int().min(0).max(1410),
  endMinute: z.number().int().min(30).max(1440),
  ratePerHourPaise: z.number().int().min(10000).max(10_000_000),
  label: z.string().trim().min(2).max(60),
  isPeak: z.boolean().default(false),
  resourceId: z.string().uuid().nullable().optional(),
  packageId: z.string().uuid().nullable().optional(),
  reason: z.string().trim().min(3).max(300),
});

export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    await assertVenuePermission(db, actor, id, "pricing.manage");

    const [rules, history] = await Promise.all([
      db
        .select()
        .from(venuePricingRules)
        .where(eq(venuePricingRules.venueId, id)),
      db
        .select()
        .from(pricingHistory)
        .where(eq(pricingHistory.venueId, id))
        .orderBy(desc(pricingHistory.createdAt))
        .limit(50),
    ]);
    return NextResponse.json({ rules, history });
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
    await assertVenuePermission(db, actor, id, "pricing.manage");

    const body = ruleSchema.parse(await req.json());
    if (body.startMinute >= body.endMinute) {
      throw new AppError(
        "startMinute must be strictly less than endMinute.",
        400,
        "VALIDATION_ERROR"
      );
    }

    const resourceId = body.resourceId ?? null;
    const packageId = body.packageId ?? null;
    if (resourceId && packageId) {
      throw new AppError(
        "A pricing rule may target either a resourceId or a packageId, not both.",
        400,
        "VALIDATION_ERROR"
      );
    }

    if (resourceId) {
      const [resRow] = await db
        .select({ id: resources.id })
        .from(resources)
        .where(and(eq(resources.id, resourceId), eq(resources.venueId, id)));
      if (!resRow) {
        throw new AppError(
          "Referenced resource does not belong to this venue.",
          404,
          "NOT_FOUND"
        );
      }
    }

    if (packageId) {
      const [pkgRow] = await db
        .select({ id: packages.id })
        .from(packages)
        .where(and(eq(packages.id, packageId), eq(packages.venueId, id)));
      if (!pkgRow) {
        throw new AppError(
          "Referenced package does not belong to this venue.",
          404,
          "NOT_FOUND"
        );
      }
    }

    const created = await db.transaction(async (tx) => {
      // Lock parent venue row first so concurrent pricing POST/PATCH mutations serialize
      // on the same lock order and cannot both pass the overlap check under READ COMMITTED.
      const [lockedVenue] = await tx
        .select({ id: venues.id })
        .from(venues)
        .where(eq(venues.id, id))
        .for("update");
      if (!lockedVenue) {
        throw new AppError("Venue not found.", 404, "NOT_FOUND");
      }

      const [conflict] = await tx
        .select({ id: venuePricingRules.id, label: venuePricingRules.label })
        .from(venuePricingRules)
        .where(
          and(
            eq(venuePricingRules.venueId, id),
            eq(venuePricingRules.dayType, body.dayType),
            eq(venuePricingRules.isActive, true),
            resourceId
              ? eq(venuePricingRules.resourceId, resourceId)
              : isNull(venuePricingRules.resourceId),
            packageId
              ? eq(venuePricingRules.packageId, packageId)
              : isNull(venuePricingRules.packageId),
            lt(venuePricingRules.startMinute, body.endMinute),
            gt(venuePricingRules.endMinute, body.startMinute)
          )
        )
        .limit(1);

      if (conflict) {
        throw new AppError(
          `Pricing rule overlaps existing active rule "${conflict.label}" in the same scope.`,
          409,
          "PRICING_RULE_OVERLAP"
        );
      }

      const [rule] = await tx
        .insert(venuePricingRules)
        .values({
          venueId: id,
          dayType: body.dayType,
          startMinute: body.startMinute,
          endMinute: body.endMinute,
          ratePerHourPaise: body.ratePerHourPaise,
          label: body.label,
          isPeak: body.isPeak,
          resourceId,
          packageId,
        })
        .returning();

      await tx.insert(pricingHistory).values({
        venueId: id,
        pricingRuleId: rule!.id,
        actorAdminId: actor.id,
        actorRole: actor.role,
        previousJson: null,
        newJson: rule!,
        reason: body.reason,
      });

      return rule!;
    });

    return NextResponse.json({ rule: created }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
