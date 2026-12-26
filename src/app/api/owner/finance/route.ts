import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { financialLedger, owners } from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertOwnerFinancialAccess } from "@/lib/marketplace/permissions";
import { getOwnerCommissionBalance } from "@/lib/marketplace/receipts-disputes";

export async function GET(req: Request) {
  try {
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    const paramOwnerId = new URL(req.url).searchParams.get("ownerId");

    let targetOwnerId = paramOwnerId ?? "";
    if (!targetOwnerId && actor.role === "OWNER") {
      const [own] = await db
        .select({ id: owners.id })
        .from(owners)
        .where(eq(owners.adminUserId, actor.id));
      targetOwnerId = own?.id ?? "";
    }
    if (!targetOwnerId) {
      throw new AppError("ownerId is required.", 400, "VALIDATION_ERROR");
    }

    await assertOwnerFinancialAccess(db, actor, targetOwnerId);

    const [balance, ledger] = await Promise.all([
      getOwnerCommissionBalance(db, actor, targetOwnerId),
      db
        .select()
        .from(financialLedger)
        .where(eq(financialLedger.ownerId, targetOwnerId))
        .orderBy(desc(financialLedger.createdAt))
        .limit(100),
    ]);

    return NextResponse.json({ commissionBalance: balance, ledger });
  } catch (err) {
    return jsonError(err);
  }
}
