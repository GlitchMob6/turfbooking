import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { issueAdminActionToken } from "@/lib/admin-tokens";
import { jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertSuperAdmin } from "@/lib/marketplace/permissions";

/**
 * Super Admin issues a single-use password reset link for a Staff/Manager/Owner account (1h TTL).
 * Immediately revokes all active sessions and sets must_change_password = true.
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

    const issued = await issueAdminActionToken(db, {
      adminUserId: id,
      purpose: "RESET",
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
