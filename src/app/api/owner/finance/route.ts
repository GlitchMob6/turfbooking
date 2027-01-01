import { NextResponse } from "next/server";
import { and, count, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import {
  commissionLedger,
  financialLedger,
  marketplaceBookings,
  owners,
  refundAttempts,
  venues,
} from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertOwnerFinancialAccess } from "@/lib/marketplace/permissions";
import { getOwnerCommissionBalance } from "@/lib/marketplace/receipts-disputes";

function clampInt(raw: string | null, fallback: number, min: number, max: number): number {
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

export async function GET(req: Request) {
  try {
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    const url = new URL(req.url);
    const paramOwnerId = url.searchParams.get("ownerId")?.trim() || null;
    const venueId = url.searchParams.get("venueId")?.trim() || null;
    const limit = clampInt(url.searchParams.get("limit"), 50, 1, 100);
    const offset = clampInt(url.searchParams.get("offset"), 0, 0, 100_000);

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

    if (venueId) {
      const [v] = await db
        .select({ id: venues.id, ownerId: venues.ownerId })
        .from(venues)
        .where(eq(venues.id, venueId));
      if (!v || v.ownerId !== targetOwnerId) {
        throw new AppError(
          "Venue does not belong to this owner.",
          403,
          "TENANT_ACCESS_DENIED"
        );
      }
    }

    const ledgerWhere = venueId
      ? and(
          eq(financialLedger.ownerId, targetOwnerId),
          eq(financialLedger.venueId, venueId)
        )
      : eq(financialLedger.ownerId, targetOwnerId);

    const commissionWhere = venueId
      ? and(
          eq(commissionLedger.ownerId, targetOwnerId),
          eq(commissionLedger.venueId, venueId)
        )
      : eq(commissionLedger.ownerId, targetOwnerId);

    const refundWhere = venueId
      ? and(
          eq(venues.ownerId, targetOwnerId),
          eq(marketplaceBookings.venueId, venueId)
        )
      : eq(venues.ownerId, targetOwnerId);

    const [
      balance,
      ledger,
      ledgerCountRows,
      commissionEntries,
      commissionCountRows,
      settlements,
      refundRows,
      refundCountRows,
    ] = await Promise.all([
      getOwnerCommissionBalance(db, actor, targetOwnerId),
      db
        .select()
        .from(financialLedger)
        .where(ledgerWhere)
        .orderBy(desc(financialLedger.createdAt))
        .limit(limit)
        .offset(offset),
      db.select({ total: count() }).from(financialLedger).where(ledgerWhere),
      db
        .select()
        .from(commissionLedger)
        .where(commissionWhere)
        .orderBy(desc(commissionLedger.createdAt))
        .limit(limit)
        .offset(offset),
      db
        .select({ total: count() })
        .from(commissionLedger)
        .where(commissionWhere),
      db
        .select()
        .from(commissionLedger)
        .where(
          and(
            eq(commissionLedger.ownerId, targetOwnerId),
            eq(commissionLedger.entryType, "SETTLEMENT_RECEIVED")
          )
        )
        .orderBy(desc(commissionLedger.createdAt))
        .limit(100),
      db
        .select({
          id: refundAttempts.id,
          refundId: refundAttempts.refundId,
          bookingId: refundAttempts.bookingId,
          bookingCode: marketplaceBookings.bookingCode,
          venueId: marketplaceBookings.venueId,
          orderId: refundAttempts.orderId,
          cfRefundId: refundAttempts.cfRefundId,
          amountPaise: refundAttempts.amountPaise,
          currency: refundAttempts.currency,
          reason: refundAttempts.reason,
          status: refundAttempts.status,
          attempts: refundAttempts.attempts,
          lastError: refundAttempts.lastError,
          nextRetryAt: refundAttempts.nextRetryAt,
          lastCheckedAt: refundAttempts.lastCheckedAt,
          createdAt: refundAttempts.createdAt,
          updatedAt: refundAttempts.updatedAt,
        })
        .from(refundAttempts)
        .innerJoin(
          marketplaceBookings,
          eq(refundAttempts.bookingId, marketplaceBookings.id)
        )
        .innerJoin(venues, eq(marketplaceBookings.venueId, venues.id))
        .where(refundWhere)
        .orderBy(desc(refundAttempts.createdAt))
        .limit(limit)
        .offset(offset),
      db
        .select({ total: count() })
        .from(refundAttempts)
        .innerJoin(
          marketplaceBookings,
          eq(refundAttempts.bookingId, marketplaceBookings.id)
        )
        .innerJoin(venues, eq(marketplaceBookings.venueId, venues.id))
        .where(refundWhere),
    ]);

    return NextResponse.json({
      commissionBalance: balance,
      ledger,
      commissionLedger: commissionEntries,
      settlements,
      refundAttempts: refundRows,
      pagination: {
        limit,
        offset,
        ledgerTotal: Number(ledgerCountRows[0]?.total ?? 0),
        commissionLedgerTotal: Number(commissionCountRows[0]?.total ?? 0),
        refundAttemptsTotal: Number(refundCountRows[0]?.total ?? 0),
      },
    });
  } catch (err) {
    return jsonError(err);
  }
}
