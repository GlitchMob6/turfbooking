import { NextResponse } from "next/server";
import { and, eq, gt, isNull, lt, ne } from "drizzle-orm";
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

const patchRuleSchema = z.object({
  dayType: z.enum(["WEEKDAY", "WEEKEND"]).optional(),
  startMinute: z.number().int().min(0).max(1410).optional(),
  endMinute: z.number().int().min(30).max(1440).optional(),
  ratePerHourPaise: z.number().int().min(10000).max(10_000_000).optional(),
  label: z.string().trim().min(2).max(60).optional(),
  isPeak: z.boolean().optional(),
  isActive: z.boolean().optional(),
  resourceId: z.string().uuid().nullable().optional(),
  packageId: z.string().uuid().nullable().optional(),
  reason: z.string().trim().min(3).max(300),
});

const deleteRuleBodySchema = z
  .object({
    reason: z.string().trim().min(1).max(300).optional(),
  })
  .optional();

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ id: string; ruleId: string }> }
) {
  try {
    const { id, ruleId } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    await assertVenuePermission(db, actor, id, "pricing.manage");

    const body = patchRuleSchema.parse(await req.json());

    const updated = await db.transaction(async (tx) => {
      // Consistent lock order across POST/PATCH/DELETE: parent venue row -> target rule row.
      const [lockedVenue] = await tx
        .select({ id: venues.id })
        .from(venues)
        .where(eq(venues.id, id))
        .for("update");
      if (!lockedVenue) {
        throw new AppError("Venue not found.", 404, "NOT_FOUND");
      }

      const [existing] = await tx
        .select()
        .from(venuePricingRules)
        .where(
          and(eq(venuePricingRules.id, ruleId), eq(venuePricingRules.venueId, id))
        )
        .for("update");
      if (!existing) {
        throw new AppError("Pricing rule not found for this venue.", 404, "NOT_FOUND");
      }

      const nextDayType = body.dayType ?? existing.dayType;
      const nextStart = body.startMinute ?? existing.startMinute;
      const nextEnd = body.endMinute ?? existing.endMinute;
      const nextActive = body.isActive ?? existing.isActive;
      const nextResourceId =
        body.resourceId !== undefined ? body.resourceId : existing.resourceId;
      const nextPackageId =
        body.packageId !== undefined ? body.packageId : existing.packageId;

      if (nextStart >= nextEnd) {
        throw new AppError(
          "startMinute must be strictly less than endMinute.",
          400,
          "VALIDATION_ERROR"
        );
      }
      if (nextResourceId && nextPackageId) {
        throw new AppError(
          "A pricing rule may target either a resourceId or a packageId, not both.",
          400,
          "VALIDATION_ERROR"
        );
      }

      if (nextResourceId && nextResourceId !== existing.resourceId) {
        const [resRow] = await tx
          .select({ id: resources.id })
          .from(resources)
          .where(and(eq(resources.id, nextResourceId), eq(resources.venueId, id)));
        if (!resRow) {
          throw new AppError(
            "Referenced resource does not belong to this venue.",
            404,
            "NOT_FOUND"
          );
        }
      }
      if (nextPackageId && nextPackageId !== existing.packageId) {
        const [pkgRow] = await tx
          .select({ id: packages.id })
          .from(packages)
          .where(and(eq(packages.id, nextPackageId), eq(packages.venueId, id)));
        if (!pkgRow) {
          throw new AppError(
            "Referenced package does not belong to this venue.",
            404,
            "NOT_FOUND"
          );
        }
      }

      if (nextActive) {
        const [conflict] = await tx
          .select({ id: venuePricingRules.id, label: venuePricingRules.label })
          .from(venuePricingRules)
          .where(
            and(
              eq(venuePricingRules.venueId, id),
              ne(venuePricingRules.id, ruleId),
              eq(venuePricingRules.dayType, nextDayType),
              eq(venuePricingRules.isActive, true),
              nextResourceId
                ? eq(venuePricingRules.resourceId, nextResourceId)
                : isNull(venuePricingRules.resourceId),
              nextPackageId
                ? eq(venuePricingRules.packageId, nextPackageId)
                : isNull(venuePricingRules.packageId),
              lt(venuePricingRules.startMinute, nextEnd),
              gt(venuePricingRules.endMinute, nextStart)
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
      }

      const [saved] = await tx
        .update(venuePricingRules)
        .set({
          dayType: nextDayType,
          startMinute: nextStart,
          endMinute: nextEnd,
          ratePerHourPaise: body.ratePerHourPaise ?? existing.ratePerHourPaise,
          label: body.label ?? existing.label,
          isPeak: body.isPeak ?? existing.isPeak,
          isActive: nextActive,
          resourceId: nextResourceId,
          packageId: nextPackageId,
          updatedAt: new Date(),
        })
        .where(
          and(eq(venuePricingRules.id, ruleId), eq(venuePricingRules.venueId, id))
        )
        .returning();

      await tx.insert(pricingHistory).values({
        venueId: id,
        pricingRuleId: ruleId,
        actorAdminId: actor.id,
        actorRole: actor.role,
        previousJson: existing,
        newJson: saved!,
        reason: body.reason,
      });

      return saved!;
    });

    return NextResponse.json({ rule: updated });
  } catch (err) {
    return jsonError(err);
  }
}

export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ id: string; ruleId: string }> }
) {
  try {
    const { id, ruleId } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    await assertVenuePermission(db, actor, id, "pricing.manage");

    const url = new URL(req.url);
    const queryReason = url.searchParams.get("reason")?.trim().slice(0, 300);
    const rawText = await req.text();
    const parsedBody = rawText.trim()
      ? deleteRuleBodySchema.parse(JSON.parse(rawText))
      : undefined;
    const reason =
      parsedBody?.reason || queryReason || "Pricing rule deactivated";

    const deactivated = await db.transaction(async (tx) => {
      // Consistent lock order across POST/PATCH/DELETE: parent venue row -> target rule row.
      const [lockedVenue] = await tx
        .select({ id: venues.id })
        .from(venues)
        .where(eq(venues.id, id))
        .for("update");
      if (!lockedVenue) {
        throw new AppError("Venue not found.", 404, "NOT_FOUND");
      }

      const [existing] = await tx
        .select()
        .from(venuePricingRules)
        .where(
          and(eq(venuePricingRules.id, ruleId), eq(venuePricingRules.venueId, id))
        )
        .for("update");
      if (!existing) {
        throw new AppError("Pricing rule not found for this venue.", 404, "NOT_FOUND");
      }
      if (!existing.isActive) {
        return existing;
      }

      const [saved] = await tx
        .update(venuePricingRules)
        .set({ isActive: false, updatedAt: new Date() })
        .where(
          and(eq(venuePricingRules.id, ruleId), eq(venuePricingRules.venueId, id))
        )
        .returning();

      await tx.insert(pricingHistory).values({
        venueId: id,
        pricingRuleId: ruleId,
        actorAdminId: actor.id,
        actorRole: actor.role,
        previousJson: existing,
        newJson: saved!,
        reason,
      });

      return saved!;
    });

    return NextResponse.json({ rule: deactivated });
  } catch (err) {
    return jsonError(err);
  }
}
