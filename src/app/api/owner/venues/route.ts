import { NextResponse } from "next/server";
import { eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { owners, venues } from "@/db/schema";
import { jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { getAssignedVenueIds } from "@/lib/marketplace/permissions";

export async function GET(req: Request) {
  try {
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    const ids = await getAssignedVenueIds(db, actor);
    if (ids.length === 0) {
      return NextResponse.json({ items: [] });
    }

    const [venueRows, directOwnerRows] = await Promise.all([
      db.select().from(venues).where(inArray(venues.id, ids)),
      actor.role === "OWNER"
        ? db
            .select({ id: owners.id })
            .from(owners)
            .where(eq(owners.adminUserId, actor.id))
        : Promise.resolve([]),
    ]);

    const directOwnerIds = new Set(directOwnerRows.map((o) => o.id));
    // Matches assertOwnerFinancialAccess() strictly: only direct owners (via owners.adminUserId)
    // and SUPER_ADMIN may access owner financial endpoints; delegated OWNERs and MANAGER/STAFF get false.
    const items = venueRows.map((v) => ({
      ...v,
      canViewOwnerFinance:
        actor.role === "SUPER_ADMIN" ||
        (actor.role === "OWNER" && directOwnerIds.has(v.ownerId)),
    }));

    return NextResponse.json({ items });
  } catch (err) {
    return jsonError(err);
  }
}
