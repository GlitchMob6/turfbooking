import { NextResponse } from "next/server";
import { and, count, desc, eq, gte, ilike, inArray, lte, or } from "drizzle-orm";
import { getDb } from "@/db";
import {
  disputes,
  marketplaceBookings,
  packages,
  receipts,
  type MarketplaceBookingStatus,
} from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertVenuePermission } from "@/lib/marketplace/permissions";

const KNOWN_STATUSES = new Set<MarketplaceBookingStatus>([
  "PENDING_PAYMENT",
  "PENDING_APPROVAL",
  "APPROVED",
  "ATTENDANCE_CONFIRMED",
  "CHECKED_IN",
  "COMPLETED",
  "REJECTED",
  "APPROVAL_EXPIRED",
  "CANCELLED_BY_CUSTOMER",
  "AUTO_CANCELLED_NO_CONFIRM",
  "CANCELLED_BY_VENUE",
  "NO_SHOW",
  "PAYMENT_FAILED",
]);

function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function clampInt(raw: string | null, fallback: number, min: number, max: number): number {
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function escapeIlike(input: string): string {
  return input.replace(/[%_\\]/g, "\\$&");
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const venueId = url.searchParams.get("venueId")?.trim() || "";
    if (!venueId) {
      throw new AppError("Query parameter 'venueId' is required.", 400, "VALIDATION_ERROR");
    }

    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    await assertVenuePermission(db, actor, venueId, "bookings.view");

    const limit = clampInt(url.searchParams.get("limit"), 50, 1, 100);
    const offset = clampInt(url.searchParams.get("offset"), 0, 0, 100_000);
    const statusParam = url.searchParams.get("status")?.trim() || "";
    const exactDate = url.searchParams.get("date")?.trim() || "";
    const fromDate = url.searchParams.get("from")?.trim() || "";
    const toDate = url.searchParams.get("to")?.trim() || "";
    const search = (
      url.searchParams.get("q") ??
      url.searchParams.get("search") ??
      ""
    ).trim();

    const conditions = [eq(marketplaceBookings.venueId, venueId)];

    if (statusParam) {
      const requested = statusParam
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      const invalid = requested.find(
        (s) => !KNOWN_STATUSES.has(s as MarketplaceBookingStatus)
      );
      if (invalid) {
        throw new AppError(
          `Unknown booking status filter: "${invalid}".`,
          400,
          "VALIDATION_ERROR"
        );
      }
      if (requested.length === 1) {
        conditions.push(
          eq(marketplaceBookings.status, requested[0] as MarketplaceBookingStatus)
        );
      } else if (requested.length > 1) {
        conditions.push(
          inArray(
            marketplaceBookings.status,
            requested as MarketplaceBookingStatus[]
          )
        );
      }
    }

    if (exactDate) {
      if (!isIsoDate(exactDate)) {
        throw new AppError("date must be YYYY-MM-DD.", 400, "VALIDATION_ERROR");
      }
      conditions.push(eq(marketplaceBookings.businessDate, exactDate));
    } else {
      if (fromDate) {
        if (!isIsoDate(fromDate)) {
          throw new AppError("from must be YYYY-MM-DD.", 400, "VALIDATION_ERROR");
        }
        conditions.push(gte(marketplaceBookings.businessDate, fromDate));
      }
      if (toDate) {
        if (!isIsoDate(toDate)) {
          throw new AppError("to must be YYYY-MM-DD.", 400, "VALIDATION_ERROR");
        }
        conditions.push(lte(marketplaceBookings.businessDate, toDate));
      }
    }

    if (search) {
      const pattern = `%${escapeIlike(search)}%`;
      conditions.push(
        or(
          ilike(marketplaceBookings.bookingCode, pattern),
          ilike(marketplaceBookings.customerName, pattern),
          ilike(marketplaceBookings.customerPhone, pattern)
        )!
      );
    }

    const whereClause = and(...conditions);

    const [rows, totalRows] = await Promise.all([
      db
        .select()
        .from(marketplaceBookings)
        .where(whereClause)
        .orderBy(desc(marketplaceBookings.createdAt))
        .limit(limit)
        .offset(offset),
      db
        .select({ total: count() })
        .from(marketplaceBookings)
        .where(whereClause),
    ]);

    const total = Number(totalRows[0]?.total ?? 0);
    if (rows.length === 0) {
      return NextResponse.json({
        items: [],
        total,
        limit,
        offset,
        hasMore: offset + rows.length < total,
      });
    }

    const bookingIds = rows.map((r) => r.id);
    const packageIds = Array.from(new Set(rows.map((r) => r.packageId)));

    const [pkgRows, receiptRows, openDisputeRows] = await Promise.all([
      db
        .select({ id: packages.id, name: packages.name })
        .from(packages)
        .where(inArray(packages.id, packageIds)),
      db
        .select({
          bookingId: receipts.bookingId,
          customerAckStatus: receipts.customerAckStatus,
        })
        .from(receipts)
        .where(inArray(receipts.bookingId, bookingIds)),
      db
        .select({ bookingId: disputes.bookingId })
        .from(disputes)
        .where(
          and(
            inArray(disputes.bookingId, bookingIds),
            inArray(disputes.status, ["OPEN", "UNDER_REVIEW"])
          )
        ),
    ]);

    const pkgNameMap = new Map(pkgRows.map((p) => [p.id, p.name]));
    const receiptMap = new Map(
      receiptRows.map((r) => [r.bookingId, r.customerAckStatus])
    );
    const openDisputeSet = new Set(openDisputeRows.map((d) => d.bookingId));
    const nowMs = Date.now();

    const items = rows.map((b) => ({
      ...b,
      packageName: pkgNameMap.get(b.packageId) ?? null,
      hasReceipt: receiptMap.has(b.id),
      receiptAckStatus: receiptMap.get(b.id) ?? null,
      hasOpenDispute: openDisputeSet.has(b.id),
      isApprovalExpired:
        b.status === "PENDING_APPROVAL" &&
        b.approvalDeadlineAt != null &&
        b.approvalDeadlineAt.getTime() <= nowMs,
    }));

    return NextResponse.json({
      items,
      total,
      limit,
      offset,
      hasMore: offset + items.length < total,
    });
  } catch (err) {
    return jsonError(err);
  }
}
