import { NextResponse } from "next/server";
import { and, asc, count, eq, ilike, inArray, or } from "drizzle-orm";
import { getDb } from "@/db";
import {
  marketplaceBookings,
  packages,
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

function isRealCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m! - 1 &&
    dt.getUTCDate() === d
  );
}

function parseStrictIntParam(
  name: string,
  raw: string,
  min: number,
  max: number
): number {
  const trimmed = raw.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) {
    throw new AppError(
      `Query parameter '${name}' must be an integer between ${min} and ${max}.`,
      400,
      "VALIDATION_ERROR"
    );
  }
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw new AppError(
      `Query parameter '${name}' must be an integer between ${min} and ${max}.`,
      400,
      "VALIDATION_ERROR"
    );
  }
  return n;
}

const LEGACY_DEFAULT_LIMIT = 200;
const PAGINATED_DEFAULT_LIMIT = 50;
const PAGINATED_MAX_LIMIT = 100;
const PAGINATED_MAX_OFFSET = 100_000;

function escapeIlike(input: string): string {
  return input.replace(/[%_\\]/g, "\\$&");
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const venueId = url.searchParams.get("venueId")?.trim() || "";
    const date = url.searchParams.get("date")?.trim() || "";
    const statusParam = url.searchParams.get("status")?.trim() || "";
    const search = (
      url.searchParams.get("search") ??
      url.searchParams.get("q") ??
      ""
    ).trim();

    if (!venueId) {
      throw new AppError("Query parameter 'venueId' is required.", 400, "VALIDATION_ERROR");
    }

    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    await assertVenuePermission(db, actor, venueId, "bookings.view");

    const hasLimitParam = url.searchParams.has("limit");
    const hasOffsetParam = url.searchParams.has("offset");
    const isPaginatedRequest = hasLimitParam || hasOffsetParam;

    let limit = LEGACY_DEFAULT_LIMIT;
    let offset = 0;
    if (isPaginatedRequest) {
      limit = hasLimitParam
        ? parseStrictIntParam(
            "limit",
            url.searchParams.get("limit") ?? "",
            1,
            PAGINATED_MAX_LIMIT
          )
        : PAGINATED_DEFAULT_LIMIT;
      offset = hasOffsetParam
        ? parseStrictIntParam(
            "offset",
            url.searchParams.get("offset") ?? "",
            0,
            PAGINATED_MAX_OFFSET
          )
        : 0;
    }

    const conditions = [eq(marketplaceBookings.venueId, venueId)];

    if (date) {
      if (!isRealCalendarDate(date)) {
        throw new AppError(
          "Query parameter 'date' must be a valid YYYY-MM-DD calendar date.",
          400,
          "VALIDATION_ERROR"
        );
      }
      conditions.push(eq(marketplaceBookings.businessDate, date));
    }

    if (statusParam) {
      const requested = statusParam
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      if (requested.length === 0) {
        throw new AppError(
          "Query parameter 'status' must include at least one valid booking status.",
          400,
          "VALIDATION_ERROR"
        );
      }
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
        .select({
          booking: marketplaceBookings,
          packageName: packages.name,
        })
        .from(marketplaceBookings)
        .leftJoin(
          packages,
          and(
            eq(marketplaceBookings.packageId, packages.id),
            eq(packages.venueId, venueId)
          )
        )
        .where(whereClause)
        .orderBy(asc(marketplaceBookings.startAt), asc(marketplaceBookings.id))
        .limit(limit)
        .offset(offset),
      db
        .select({ total: count() })
        .from(marketplaceBookings)
        .where(whereClause),
    ]);

    const total = Number(totalRows[0]?.total ?? 0);
    const items = rows.map((row) => ({
      ...row.booking,
      packageName: row.packageName ?? null,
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
