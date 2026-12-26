import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { auditLogs, venues } from "@/db/schema";
import { jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertSuperAdmin } from "@/lib/marketplace/permissions";
import { registerVenue } from "@/lib/marketplace/venue-service";

const createVenueSchema = z.object({
  ownerId: z.string().uuid(),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9-]+$/).min(3).max(80),
  name: z.string().trim().min(2).max(120),
  city: z.string().trim().max(80).optional(),
  locality: z.string().trim().max(80).optional(),
  timezone: z.string().trim().max(64).optional(),
  supportPhone: z.string().trim().max(20).optional(),
  reservationFeeMode: z.enum(["MANDATORY", "OPTIONAL", "NONE"]).optional(),
  approvalDeadlineMinutes: z.number().int().min(5).max(120).optional(),
});

export async function GET(req: Request) {
  try {
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    assertSuperAdmin(actor);
    const items = await db.select().from(venues).orderBy(desc(venues.createdAt));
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
    const venue = await registerVenue(db, actor, body);

    await db.insert(auditLogs).values({
      actorType: "ADMIN",
      actorId: actor.id,
      actorLabel: actor.name,
      action: "VENUE_REGISTERED",
      entityType: "VENUE",
      entityId: venue.id,
      afterJson: { slug: venue.slug, name: venue.name, ownerId: venue.ownerId },
    });

    return NextResponse.json({ venue }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
