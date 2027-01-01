import { NextResponse } from "next/server";
import { and, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import {
  auditLogs,
  marketplaceBookings,
  packages,
  resources,
  venuePricingRules,
  venueSchedules,
  venues,
} from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import {
  assertOwnerOrSuperAdminForVenue,
  assertSuperAdmin,
} from "@/lib/marketplace/permissions";
import { isAllowedGoogleMapsUrl } from "@/lib/marketplace/maps-resolver";
import { PLATFORM_STANDARD_CANCEL_TIERS } from "@/lib/marketplace/pricing";
import { isValidIanaTimezone } from "@/lib/marketplace/timezone";
import { getVenueReadiness } from "@/lib/marketplace/venue-service";

const cancelPolicyTierSchema = z.object({
  minHoursBefore: z.number().int().min(0).max(720),
  refundPercent: z.number().int().min(0).max(100),
});

function pickTierRefundPercent(
  tiers: Array<{ minHoursBefore: number; refundPercent: number }>,
  hoursBefore: number
): number {
  const sorted = [...tiers].sort((a, b) => b.minHoursBefore - a.minHoursBefore);
  for (const tier of sorted) {
    if (hoursBefore >= tier.minHoursBefore) {
      return tier.refundPercent;
    }
  }
  return 0;
}

function validateCancelPolicyMeetsPlatformMinimum(
  tiers: Array<{ minHoursBefore: number; refundPercent: number }>
): string | null {
  const seenHours = new Set<number>();
  for (const t of tiers) {
    if (seenHours.has(t.minHoursBefore)) {
      return `Duplicate cancellation tier for ${t.minHoursBefore} hours.`;
    }
    seenHours.add(t.minHoursBefore);
  }
  if (!seenHours.has(0)) {
    return "Cancellation policy must include a fallback tier with minHoursBefore = 0.";
  }

  const checkpoints = Array.from(
    new Set([
      ...PLATFORM_STANDARD_CANCEL_TIERS.map((t) => t.minHoursBefore),
      ...tiers.map((t) => t.minHoursBefore),
    ])
  ).sort((a, b) => b - a);

  for (const hours of checkpoints) {
    const platformMin = pickTierRefundPercent(PLATFORM_STANDARD_CANCEL_TIERS, hours);
    const venuePct = pickTierRefundPercent(tiers, hours);
    if (venuePct < platformMin) {
      return `Cancellation policy at ${hours}h+ (${venuePct}%) cannot be weaker than platform minimum (${platformMin}%).`;
    }
  }
  return null;
}

const httpsUrlSchema = z
  .string()
  .trim()
  .url()
  .refine((u) => u.startsWith("https://"), "Photo URLs must start with https://");

const mapsUrlSchema = z
  .string()
  .trim()
  .url("Enter a valid Google Maps link.")
  .refine(
    (u) => isAllowedGoogleMapsUrl(u),
    "Use an HTTPS Google Maps link (maps.app.goo.gl or google.com/maps)."
  );

const patchVenueSchema = z.object({
  // Editable by both SUPER_ADMIN and owning OWNER
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(1000).optional(),
  address: z.string().trim().max(300).optional(),
  city: z.string().trim().max(80).optional(),
  locality: z.string().trim().max(80).optional(),
  googleMapsUrl: mapsUrlSchema.optional().nullable(),
  lat: z.number().min(-90).max(90).optional().nullable(),
  lng: z.number().min(-180).max(180).optional().nullable(),
  timezone: z.string().trim().max(64).optional(),
  supportPhone: z.string().trim().max(20).optional(),
  photos: z.array(httpsUrlSchema).max(10).optional(),
  amenities: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  advanceBookingDays: z.number().int().min(1).max(60).optional(),
  slotStepMinutes: z.number().int().min(15).max(120).optional(),
  minBookingMinutes: z.number().int().min(30).max(360).optional(),
  maxBookingMinutes: z.number().int().min(30).max(720).optional(),
  lateArrivalGraceMinutes: z.number().int().min(0).max(60).optional(),
  cancelPolicyJson: z.array(cancelPolicyTierSchema).min(1).max(10).optional(),
  // SUPER_ADMIN-only fields
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, "URL slug must be at least 3 characters.")
    .max(80, "URL slug must be 80 characters or fewer.")
    .regex(
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      "URL slug must contain only lowercase letters, numbers, and hyphens (e.g. sai-sports-turf)."
    )
    .optional(),
  status: z.enum(["ACTIVE", "PAUSED", "INACTIVE"]).optional(),
  reservationFeeMode: z.enum(["MANDATORY", "OPTIONAL", "NONE"]).optional(),
  approvalDeadlineMinutes: z.number().int().min(5).max(120).optional(),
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

    const [venue] = await db.select().from(venues).where(eq(venues.id, id));
    if (!venue) throw new AppError("Venue not found.", 404, "NOT_FOUND");

    const [venueResources, venuePackages, schedules, pricingRules, readiness] =
      await Promise.all([
        db.select().from(resources).where(eq(resources.venueId, id)),
        db.select().from(packages).where(eq(packages.venueId, id)),
        db.select().from(venueSchedules).where(eq(venueSchedules.venueId, id)),
        db.select().from(venuePricingRules).where(eq(venuePricingRules.venueId, id)),
        getVenueReadiness(db, id),
      ]);

    return NextResponse.json({
      venue,
      resources: venueResources,
      packages: venuePackages,
      schedules,
      pricingRules,
      readiness,
    });
  } catch (err) {
    return jsonError(err);
  }
}

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    await assertOwnerOrSuperAdminForVenue(db, actor, id);

    const body = patchVenueSchema.parse(await req.json());

    const superAdminOnlyTouched =
      body.slug !== undefined ||
      body.status !== undefined ||
      body.reservationFeeMode !== undefined ||
      body.approvalDeadlineMinutes !== undefined;

    if (superAdminOnlyTouched && actor.role !== "SUPER_ADMIN") {
      throw new AppError(
        "Only Super Admin can change venue slug, status, reservation fee mode, or approval deadline.",
        403,
        "PERMISSION_DENIED"
      );
    }

    if (body.timezone !== undefined && !isValidIanaTimezone(body.timezone)) {
      throw new AppError(
        `Invalid IANA timezone identifier: "${body.timezone}".`,
        400,
        "VALIDATION_ERROR"
      );
    }

    if (body.cancelPolicyJson !== undefined) {
      const policyError = validateCancelPolicyMeetsPlatformMinimum(
        body.cancelPolicyJson
      );
      if (policyError) {
        throw new AppError(policyError, 400, "CANCEL_POLICY_BELOW_PLATFORM_MINIMUM");
      }
    }

    if (body.status === "ACTIVE") {
      const preReadiness = await getVenueReadiness(db, id);
      if (!preReadiness.readyToPublish) {
        throw new AppError(
          `Cannot publish venue yet. Add ${preReadiness.missing.join(", ")}.`,
          400,
          "VENUE_NOT_READY"
        );
      }
    }

    const updated = await db.transaction(async (tx) => {
      // Lock order: parent venues row FOR UPDATE first (shared with PUT /api/owner/venues/[id]/schedules
      // and pricing POST/PATCH/DELETE) so slotStepMinutes changes cannot race with schedule updates.
      const [existing] = await tx
        .select()
        .from(venues)
        .where(eq(venues.id, id))
        .for("update");
      if (!existing) throw new AppError("Venue not found.", 404, "NOT_FOUND");

      const effectiveSlotStep = body.slotStepMinutes ?? existing.slotStepMinutes;
      const effectiveMinDuration = body.minBookingMinutes ?? existing.minBookingMinutes;
      const effectiveMaxDuration = body.maxBookingMinutes ?? existing.maxBookingMinutes;

      if (effectiveMinDuration > effectiveMaxDuration) {
        throw new AppError(
          "Minimum booking duration cannot exceed maximum booking duration.",
          400,
          "VALIDATION_ERROR"
        );
      }
      if (effectiveMinDuration < effectiveSlotStep) {
        throw new AppError(
          "Minimum booking duration cannot be smaller than the slot step.",
          400,
          "VALIDATION_ERROR"
        );
      }
      if (
        effectiveMinDuration % effectiveSlotStep !== 0 ||
        effectiveMaxDuration % effectiveSlotStep !== 0
      ) {
        throw new AppError(
          `Minimum and maximum booking durations must be multiples of slotStepMinutes (${effectiveSlotStep}).`,
          400,
          "VALIDATION_ERROR"
        );
      }

      if (
        body.slotStepMinutes !== undefined &&
        body.slotStepMinutes !== existing.slotStepMinutes
      ) {
        const openSchedules = await tx
          .select({
            dayOfWeek: venueSchedules.dayOfWeek,
            totalOperatingMinutes: venueSchedules.totalOperatingMinutes,
          })
          .from(venueSchedules)
          .where(
            and(
              eq(venueSchedules.venueId, id),
              eq(venueSchedules.isClosed, false)
            )
          );
        const incompatible = openSchedules.find(
          (s) => s.totalOperatingMinutes % effectiveSlotStep !== 0
        );
        if (incompatible) {
          throw new AppError(
            `Cannot change slotStepMinutes to ${effectiveSlotStep}: existing open schedule (${incompatible.totalOperatingMinutes} min) is not evenly divisible. Update venue schedules first.`,
            400,
            "SCHEDULE_SLOT_STEP_MISMATCH"
          );
        }
      }

      if (body.slug && body.slug !== existing.slug) {
        const [conflict] = await tx
          .select({ id: venues.id })
          .from(venues)
          .where(and(eq(venues.slug, body.slug), ne(venues.id, id)));
        if (conflict) {
          throw new AppError(
            `Slug "${body.slug}" is already used by another venue.`,
            409,
            "SLUG_EXISTS"
          );
        }
      }

      const updates: Partial<typeof venues.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (body.name !== undefined) updates.name = body.name;
      if (body.description !== undefined) updates.description = body.description;
      if (body.address !== undefined) updates.address = body.address;
      if (body.city !== undefined) updates.city = body.city;
      if (body.locality !== undefined) updates.locality = body.locality;
      if (body.googleMapsUrl !== undefined) updates.googleMapsUrl = body.googleMapsUrl;
      if (body.lat !== undefined) updates.lat = body.lat != null ? body.lat.toFixed(6) : null;
      if (body.lng !== undefined) updates.lng = body.lng != null ? body.lng.toFixed(6) : null;
      if (body.timezone !== undefined) updates.timezone = body.timezone;
      if (body.supportPhone !== undefined) updates.supportPhone = body.supportPhone;
      if (body.photos !== undefined) updates.photos = body.photos;
      if (body.amenities !== undefined) updates.amenities = body.amenities;
      if (body.advanceBookingDays !== undefined) updates.advanceBookingDays = body.advanceBookingDays;
      if (body.slotStepMinutes !== undefined) updates.slotStepMinutes = body.slotStepMinutes;
      if (body.minBookingMinutes !== undefined) updates.minBookingMinutes = body.minBookingMinutes;
      if (body.maxBookingMinutes !== undefined) updates.maxBookingMinutes = body.maxBookingMinutes;
      if (body.lateArrivalGraceMinutes !== undefined) {
        updates.lateArrivalGraceMinutes = body.lateArrivalGraceMinutes;
      }
      if (body.cancelPolicyJson !== undefined) {
        updates.cancelPolicyJson = [...body.cancelPolicyJson].sort(
          (a, b) => b.minHoursBefore - a.minHoursBefore
        );
      }
      if (actor.role === "SUPER_ADMIN") {
        if (body.slug !== undefined) updates.slug = body.slug;
        if (body.status !== undefined) updates.status = body.status;
        if (body.reservationFeeMode !== undefined) {
          updates.reservationFeeMode = body.reservationFeeMode;
        }
        if (body.approvalDeadlineMinutes !== undefined) {
          updates.approvalDeadlineMinutes = body.approvalDeadlineMinutes;
        }
      }

      const [saved] = await tx
        .update(venues)
        .set(updates)
        .where(eq(venues.id, id))
        .returning();

      await tx.insert(auditLogs).values({
        actorType: "ADMIN",
        actorId: actor.id,
        actorLabel: `${actor.name} (${actor.role})`,
        action:
          body.status === "ACTIVE" && existing.status !== "ACTIVE"
            ? "VENUE_PUBLISHED"
            : "VENUE_UPDATED",
        entityType: "VENUE",
        entityId: id,
        afterJson: updates,
      });

      return saved!;
    });

    const readiness = await getVenueReadiness(db, id);
    return NextResponse.json({ venue: updated, readiness });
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
    assertSuperAdmin(actor);

    const [existing] = await db.select().from(venues).where(eq(venues.id, id));
    if (!existing) throw new AppError("Venue not found.", 404, "NOT_FOUND");

    const activeBookings = await db
      .select({ id: marketplaceBookings.id })
      .from(marketplaceBookings)
      .where(
        and(
          eq(marketplaceBookings.venueId, id),
          inArray(marketplaceBookings.status, [
            "PENDING_PAYMENT",
            "PENDING_APPROVAL",
            "APPROVED",
            "ATTENDANCE_CONFIRMED",
            "CHECKED_IN",
          ])
        )
      )
      .limit(1);

    if (activeBookings.length > 0) {
      throw new AppError(
        "Resolve active bookings before deleting this venue (you can pause it instead).",
        409,
        "ACTIVE_BOOKINGS_EXIST"
      );
    }

    await db.delete(venues).where(eq(venues.id, id));
    await db.insert(auditLogs).values({
      actorType: "ADMIN",
      actorId: actor.id,
      actorLabel: actor.name,
      action: "VENUE_DELETED",
      entityType: "VENUE",
      entityId: id,
      beforeJson: { slug: existing.slug, name: existing.name },
    });

    return NextResponse.json({ deleted: true });
  } catch (err) {
    return jsonError(err);
  }
}
