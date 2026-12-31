import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { owners } from "@/db/schema";
import { issueAdminActionToken } from "@/lib/admin-tokens";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertSuperAdmin } from "@/lib/marketplace/permissions";

/**
 * Super Admin issues a single-use Owner invitation link (24h TTL).
 * Link is displayed ONCE inside Super Admin UI until email delivery is configured.
 */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    assertSuperAdmin(actor);

    const [owner] = await db
      .select({ id: owners.id, adminUserId: owners.adminUserId })
      .from(owners)
      .where(eq(owners.id, id));
    if (!owner) {
      throw new AppError("Owner not found.", 404, "NOT_FOUND");
    }

    const issued = await issueAdminActionToken(db, {
      adminUserId: owner.adminUserId,
      purpose: "INVITE",
      createdByAdminId: actor.id,
      actorLabel: actor.name,
    });

    return NextResponse.json(
      {
        setupUrl: issued.setupUrl,
        expiresAt: issued.expiresAt.toISOString(),
        purpose: issued.purpose,
        singleUse: true,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return jsonError(err);
  }
}
