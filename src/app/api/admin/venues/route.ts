import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { auditLogs, owners, venueSchedules, venues } from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertSuperAdmin } from "@/lib/marketplace/permissions";
import { isAllowedGoogleMapsUrl } from "@/lib/marketplace/maps-resolver";
import { getVenueReadiness, registerVenue } from "@/lib/marketplace/venue-service";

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

const createVenueSchema = z.object({
  ownerId: z.string().uuid(),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, "URL slug must be at least 3 characters.")
    .max(80, "URL slug must be 80 characters or fewer.")
    .regex(
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      "URL slug must contain only lowercase letters, numbers, and hyphens (e.g. sai-sports-turf). Add photo URLs inside the Venue Card Builder."
    ),
  name: z.string().trim().min(2).max(120),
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
  reservationFeeMode: z.enum(["MANDATORY", "OPTIONAL", "NONE"]).optional(),
  approvalDeadlineMinutes: z.number().int().min(5).max(120).optional(),
});

export async function GET(req: Request) {
  try {
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    assertSuperAdmin(actor);

    const rows = await db
      .select({
        venue: venues,
        ownerBusinessName: owners.businessName,
      })
      .from(venues)
      .leftJoin(owners, eq(venues.ownerId, owners.id))
      .orderBy(desc(venues.createdAt));

    const items = await Promise.all(
      rows.map(async ({ venue, ownerBusinessName }) => {
        const readiness = await getVenueReadiness(db, venue.id);
        return {
          ...venue,
          ownerBusinessName: ownerBusinessName ?? "",
          readiness,
        };
      })
    );

    return NextResponse.json({ items });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: Request) {
  try {
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    assertSuperAdmin(actor);

    const body = createVenueSchema.parse(await req.json());
    const [existingSlug] = await db
      .select({ id: venues.id })
      .from(venues)
      .where(eq(venues.slug, body.slug));
    if (existingSlug) {
      throw new AppError(
        `A venue with slug "${body.slug}" already exists.`,
        409,
        "SLUG_EXISTS"
      );
    }

    // Real-time Super Admin venue creation always starts in PAUSED (draft) mode
    // until >= 1 ground, package, operating schedule, and pricing rule exist.
    const venue = await registerVenue(db, actor, {
      ownerId: body.ownerId,
      slug: body.slug,
      name: body.name,
      description: body.description,
      address: body.address,
      city: body.city,
      locality: body.locality,
      googleMapsUrl: body.googleMapsUrl ?? null,
      lat: body.lat != null ? body.lat.toFixed(6) : null,
      lng: body.lng != null ? body.lng.toFixed(6) : null,
      timezone: body.timezone,
      supportPhone: body.supportPhone,
      photos: body.photos,
      amenities: body.amenities,
      status: "PAUSED",
      advanceBookingDays: body.advanceBookingDays,
      slotStepMinutes: body.slotStepMinutes ?? 60,
      minBookingMinutes: body.minBookingMinutes ?? 60,
      maxBookingMinutes: body.maxBookingMinutes ?? 360,
      lateArrivalGraceMinutes: body.lateArrivalGraceMinutes,
      reservationFeeMode: body.reservationFeeMode,
      approvalDeadlineMinutes: body.approvalDeadlineMinutes,
    });

    // Auto-create the common default turf schedule: 05:00 AM -> 01:00 AM (20 x 1-hr slots)
    await db.insert(venueSchedules).values({
      venueId: venue.id,
      dayOfWeek: null,
      openMinuteOfDay: 300,
      totalOperatingMinutes: 1200,
      isClosed: false,
    });

    await db.insert(auditLogs).values({
      actorType: "ADMIN",
      actorId: actor.id,
      actorLabel: actor.name,
      action: "VENUE_REGISTERED",
      entityType: "VENUE",
      entityId: venue.id,
      afterJson: {
        slug: venue.slug,
        name: venue.name,
        ownerId: venue.ownerId,
        status: venue.status,
      },
    });

    const readiness = await getVenueReadiness(db, venue.id);
    return NextResponse.json(
      { venue: { ...venue, readiness } },
      { status: 201 }
    );
  } catch (err) {
    return jsonError(err);
  }
}
