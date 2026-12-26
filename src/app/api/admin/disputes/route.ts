import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { getDb } from "@/db";
import { disputes } from "@/db/schema";
import { jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertSuperAdmin } from "@/lib/marketplace/permissions";

export async function GET(req: Request) {
  try {
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    assertSuperAdmin(actor);
    const items = await db
      .select()
      .from(disputes)
      .orderBy(desc(disputes.createdAt))
      .limit(100);
    return NextResponse.json({ items });
  } catch (err) {
    return jsonError(err);
  }
}
