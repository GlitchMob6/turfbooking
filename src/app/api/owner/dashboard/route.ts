import { NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import {
  disputes,
  marketplaceBookings,
  owners,
  roleAssignments,
  venues,
  type CollectionStatus,
  type MarketplaceBookingStatus,
} from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import {
  assertVenuePermission,
  getAssignedVenueIds,
} from "@/lib/marketplace/permissions";
import { getOwnerCommissionBalance } from "@/lib/marketplace/receipts-disputes";
import { formatDateInTimezone } from "@/lib/marketplace/timezone";

const ACTIVE_GROSS_STATUSES = new Set<MarketplaceBookingStatus>([
  "PENDING_APPROVAL",
  "APPROVED",
  "ATTENDANCE_CONFIRMED",
  "CHECKED_IN",
  "COMPLETED",
]);

const PENDING_COLLECTION_STATUSES = new Set<MarketplaceBookingStatus>([
  "APPROVED",
  "ATTENDANCE_CONFIRMED",
  "CHECKED_IN",
]);

const COLLECTED_STATUSES = new Set<CollectionStatus>([
  "COLLECTED",
  "COLLECTED_VARIANCE",
  "DISPUTED",
  "RESOLVED",
]);

const CANCELLED_LIKE_STATUSES = new Set<MarketplaceBookingStatus>([
  "REJECTED",
  "APPROVAL_EXPIRED",
  "CANCELLED_BY_CUSTOMER",
  "AUTO_CANCELLED_NO_CONFIRM",
  "CANCELLED_BY_VENUE",
  "NO_SHOW",
]);

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const requestedVenueId = url.searchParams.get("venueId")?.trim() || null;
    const requestedDate = url.searchParams.get("date")?.trim() || null;
    if (requestedDate && !/^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) {
      throw new AppError(
        "Query parameter 'date' must be formatted as YYYY-MM-DD.",
        400,
        "VALIDATION_ERROR"
      );
    }

    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    const now = new Date();

    let targetVenueIds: string[];
    let canViewRevenue = actor.role === "OWNER" || actor.role === "SUPER_ADMIN";
    if (requestedVenueId) {
      await assertVenuePermission(db, actor, requestedVenueId, "bookings.view");
      targetVenueIds = [requestedVenueId];
      if (actor.role === "STAFF" || actor.role === "MANAGER") {
        // STAFF and MANAGER never receive venue revenue KPIs merely via bookings.view; require explicit finance.view grant.
        const assignments = await db
          .select({ permissions: roleAssignments.permissions })
          .from(roleAssignments)
          .where(
            and(
              eq(roleAssignments.adminUserId, actor.id),
              eq(roleAssignments.venueId, requestedVenueId),
              eq(roleAssignments.role, actor.role),
              eq(roleAssignments.isActive, true)
            )
          );
        canViewRevenue = assignments.some(
          (a) =>
            Array.isArray(a.permissions) && a.permissions.includes("finance.view")
        );
      }
    } else {
      if (actor.role === "STAFF") {
        throw new AppError(
          "Owner, Manager, or Super Admin role required for dashboard overview.",
          403,
          "PERMISSION_DENIED"
        );
      }
      targetVenueIds = Array.from(new Set(await getAssignedVenueIds(db, actor)));
      if (actor.role === "MANAGER") {
        if (targetVenueIds.length === 0) {
          canViewRevenue = false;
        } else {
          // For multi-venue Manager overview, expose aggregate revenue only when every scoped venue has active finance.view.
          const assignments = await db
            .select({
              venueId: roleAssignments.venueId,
              permissions: roleAssignments.permissions,
            })
            .from(roleAssignments)
            .where(
              and(
                eq(roleAssignments.adminUserId, actor.id),
                eq(roleAssignments.role, "MANAGER"),
                eq(roleAssignments.isActive, true),
                inArray(roleAssignments.venueId, targetVenueIds)
              )
            );
          const financeVenueIds = new Set<string>();
          for (const a of assignments) {
            if (
              a.venueId &&
              Array.isArray(a.permissions) &&
              a.permissions.includes("finance.view")
            ) {
              financeVenueIds.add(a.venueId);
            }
          }
          canViewRevenue = targetVenueIds.every((id) => financeVenueIds.has(id));
        }
      }
    }

    if (targetVenueIds.length === 0) {
      return NextResponse.json({
        generatedAt: now.toISOString(),
        scopeVenueIds: [],
        venues: [],
        bookings: {
          totalCount: 0,
          todayCount: 0,
          pendingApprovalCount: 0,
          expiredApprovalPendingCount: 0,
          approvedCount: 0,
          attendanceConfirmedCount: 0,
          checkedInCount: 0,
          completedCount: 0,
          cancelledCount: 0,
        },
        revenue: canViewRevenue
          ? {
              grossBookingValuePaise: 0,
              collectedOnlineFeesPaise: 0,
              forfeitedFeesPaise: 0,
              collectedAtVenuePaise: 0,
              totalCollectedPaise: 0,
              pendingCollectionPaise: 0,
              pendingRefundsPaise: 0,
              pendingRefundCount: 0,
            }
          : null,
        disputes: { openCount: 0 },
        commissionBalance: null,
      });
    }

    const venueRows = await db
      .select({
        id: venues.id,
        ownerId: venues.ownerId,
        name: venues.name,
        slug: venues.slug,
        city: venues.city,
        status: venues.status,
        timezone: venues.timezone,
      })
      .from(venues)
      .where(inArray(venues.id, targetVenueIds));

    if (requestedVenueId && venueRows.length === 0) {
      throw new AppError("Venue not found.", 404, "NOT_FOUND");
    }

    const [bookingRows, openDisputeRows] = await Promise.all([
      db
        .select({
          venueId: marketplaceBookings.venueId,
          businessDate: marketplaceBookings.businessDate,
          status: marketplaceBookings.status,
          approvalDeadlineAt: marketplaceBookings.approvalDeadlineAt,
          totalPaise: marketplaceBookings.totalPaise,
          reservationFeeStatus: marketplaceBookings.reservationFeeStatus,
          reservationFeePaise: marketplaceBookings.reservationFeePaise,
          remainingDuePaise: marketplaceBookings.remainingDuePaise,
          actualCollectedPaise: marketplaceBookings.actualCollectedPaise,
          collectionStatus: marketplaceBookings.collectionStatus,
        })
        .from(marketplaceBookings)
        .where(inArray(marketplaceBookings.venueId, targetVenueIds)),
      db
        .select({ id: disputes.id })
        .from(disputes)
        .where(
          and(
            inArray(disputes.venueId, targetVenueIds),
            inArray(disputes.status, ["OPEN", "UNDER_REVIEW"])
          )
        ),
    ]);

    const venueById = new Map(venueRows.map((v) => [v.id, v]));
    const pendingByVenue = new Map<string, number>();

    let todayCount = 0;
    let pendingApprovalCount = 0;
    let expiredApprovalPendingCount = 0;
    let approvedCount = 0;
    let attendanceConfirmedCount = 0;
    let checkedInCount = 0;
    let completedCount = 0;
    let cancelledCount = 0;

    let grossBookingValuePaise = 0;
    let collectedOnlineFeesPaise = 0;
    let forfeitedFeesPaise = 0;
    let collectedAtVenuePaise = 0;
    let pendingCollectionPaise = 0;
    let pendingRefundsPaise = 0;
    let pendingRefundCount = 0;

    for (const b of bookingRows) {
      const venue = venueById.get(b.venueId);
      const refDate =
        requestedDate ??
        (venue ? formatDateInTimezone(now, venue.timezone) : formatDateInTimezone(now, "Asia/Kolkata"));
      if (b.businessDate === refDate) {
        todayCount += 1;
      }

      if (b.status === "PENDING_APPROVAL") {
        const isExpired =
          b.approvalDeadlineAt != null && b.approvalDeadlineAt.getTime() <= now.getTime();
        if (isExpired) {
          expiredApprovalPendingCount += 1;
        } else {
          pendingApprovalCount += 1;
          pendingByVenue.set(b.venueId, (pendingByVenue.get(b.venueId) ?? 0) + 1);
        }
      } else if (b.status === "APPROVED") {
        approvedCount += 1;
      } else if (b.status === "ATTENDANCE_CONFIRMED") {
        attendanceConfirmedCount += 1;
      } else if (b.status === "CHECKED_IN") {
        checkedInCount += 1;
      } else if (b.status === "COMPLETED") {
        completedCount += 1;
      } else if (CANCELLED_LIKE_STATUSES.has(b.status)) {
        cancelledCount += 1;
      }

      if (ACTIVE_GROSS_STATUSES.has(b.status)) {
        grossBookingValuePaise += b.totalPaise;
      }
      if (b.reservationFeeStatus === "PAID") {
        collectedOnlineFeesPaise += b.reservationFeePaise;
      } else if (b.reservationFeeStatus === "FORFEITED") {
        forfeitedFeesPaise += b.reservationFeePaise;
      } else if (b.reservationFeeStatus === "REFUND_PENDING") {
        pendingRefundsPaise += b.reservationFeePaise;
        pendingRefundCount += 1;
      }
      if (COLLECTED_STATUSES.has(b.collectionStatus)) {
        collectedAtVenuePaise += b.actualCollectedPaise ?? 0;
      }
      if (PENDING_COLLECTION_STATUSES.has(b.status)) {
        pendingCollectionPaise += b.remainingDuePaise;
      }
    }

    // Commission balance is exposed strictly when caller has direct Owner financial access or SUPER_ADMIN.
    let commissionBalance: {
      ownerId: string;
      accruedPaise: number;
      adjustmentsPaise: number;
      settledPaise: number;
      balanceDuePaise: number;
    } | null = null;

    if (actor.role === "SUPER_ADMIN" && venueRows.length > 0) {
      const uniqueOwnerIds = Array.from(new Set(venueRows.map((v) => v.ownerId)));
      if (uniqueOwnerIds.length === 1) {
        commissionBalance = await getOwnerCommissionBalance(db, actor, uniqueOwnerIds[0]!);
      }
    } else if (actor.role === "OWNER") {
      const [directOwner] = await db
        .select({ id: owners.id })
        .from(owners)
        .where(eq(owners.adminUserId, actor.id));
      if (
        directOwner &&
        venueRows.every((v) => v.ownerId === directOwner.id)
      ) {
        commissionBalance = await getOwnerCommissionBalance(db, actor, directOwner.id);
      }
    }

    return NextResponse.json({
      generatedAt: now.toISOString(),
      scopeVenueIds: targetVenueIds,
      venues: venueRows.map((v) => ({
        id: v.id,
        name: v.name,
        slug: v.slug,
        city: v.city,
        status: v.status,
        timezone: v.timezone,
        pendingApprovalCount: pendingByVenue.get(v.id) ?? 0,
      })),
      bookings: {
        totalCount: bookingRows.length,
        todayCount,
        pendingApprovalCount,
        expiredApprovalPendingCount,
        approvedCount,
        attendanceConfirmedCount,
        checkedInCount,
        completedCount,
        cancelledCount,
      },
      revenue: canViewRevenue
        ? {
            grossBookingValuePaise,
            collectedOnlineFeesPaise,
            forfeitedFeesPaise,
            collectedAtVenuePaise,
            totalCollectedPaise: collectedOnlineFeesPaise + collectedAtVenuePaise,
            pendingCollectionPaise,
            pendingRefundsPaise,
            pendingRefundCount,
          }
        : null,
      disputes: {
        openCount: openDisputeRows.length,
      },
      commissionBalance,
    });
  } catch (err) {
    return jsonError(err);
  }
}
