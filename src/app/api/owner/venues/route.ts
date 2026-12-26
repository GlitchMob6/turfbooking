import { NextResponse } from "next/server";
import { inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { venues } from "@/db/schema";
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
    const items = await db.select().from(venues).where(inArray(venues.id, ids));
    return NextResponse.json({ items });
  } catch (err) {
    return jsonError(err);
  }
}
