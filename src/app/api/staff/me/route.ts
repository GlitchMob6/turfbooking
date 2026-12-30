import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { roleAssignments, venues } from "@/db/schema";
import { jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";

export async function GET(req: Request) {
  try {
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);

    const assignments = await db
      .select({
        venueId: roleAssignments.venueId,
        permissions: roleAssignments.permissions,
        venueName: venues.name,
        venueTimezone: venues.timezone,
      })
      .from(roleAssignments)
      .innerJoin(venues, eq(roleAssignments.venueId, venues.id))
      .where(
        and(
          eq(roleAssignments.adminUserId, actor.id),
          eq(roleAssignments.role, "STAFF"),
          eq(roleAssignments.isActive, true)
        )
      );

    return NextResponse.json({
      user: {
        id: actor.id,
        role: actor.role,
        email: actor.email,
        name: actor.name,
        assignedVenues: assignments.map((a) => {
          const perms = Array.isArray(a.permissions) ? a.permissions : [];
          return {
            ...a,
            permissions:
              perms.includes("bookings.view") && !perms.includes("bookings.approve")
                ? [...perms, "bookings.approve"]
                : perms,
          };
        }),
      },
    });
  } catch (err) {
    return jsonError(err);
  }
}
