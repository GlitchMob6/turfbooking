import { NextResponse } from "next/server";
import { and, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import {
  adminUsers,
  auditLogs,
  changeRequests,
  commissionLedger,
  deviceTokens,
  disputes,
  financialLedger,
  marketplaceBookings,
  owners,
  packages,
  pricingHistory,
  resources,
  roleAssignments,
  sessions,
  venueHolidays,
  venuePricingRules,
  venueSchedules,
  venues,
} from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertSuperAdmin } from "@/lib/marketplace/permissions";

const patchOwnerSchema = z.object({
  status: z.enum(["ACTIVE", "SUSPENDED", "INACTIVE"]),
});

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    assertSuperAdmin(actor);

    const body = patchOwnerSchema.parse(await req.json());
    const [owner] = await db.select().from(owners).where(eq(owners.id, id));
    if (!owner) throw new AppError("Owner not found.", 404, "NOT_FOUND");

    const now = new Date();
    const isActive = body.status === "ACTIVE";

    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(owners)
        .set({ status: body.status, updatedAt: now })
        .where(eq(owners.id, id))
        .returning();

      await tx
        .update(adminUsers)
        .set({ isActive, updatedAt: now })
        .where(eq(adminUsers.id, owner.adminUserId));

      if (!isActive) {
        await tx
          .update(sessions)
          .set({ revokedAt: now })
          .where(
            and(
              eq(sessions.subjectType, "ADMIN"),
              eq(sessions.subjectId, owner.adminUserId)
            )
          );
      }

      return row!;
    });

    await db.insert(auditLogs).values({
      actorType: "ADMIN",
      actorId: actor.id,
      actorLabel: `${actor.name} (${actor.role})`,
      action: "OWNER_STATUS_UPDATED",
      entityType: "OWNER",
      entityId: id,
      beforeJson: { status: owner.status },
      afterJson: { status: body.status },
    });

    return NextResponse.json({ owner: updated });
  } catch (err) {
    return jsonError(err);
  }
}

/**
 * Deletes an Owner and CASCADE-deletes their empty/draft venues (zero bookings,
 * ledgers, or disputes). Blocks deletion with 409 HAS_HISTORICAL_RECORDS if any
 * immutable booking, ledger, or dispute history exists.
 */
export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    assertSuperAdmin(actor);

    const [owner] = await db.select().from(owners).where(eq(owners.id, id));
    if (!owner) throw new AppError("Owner not found.", 404, "NOT_FOUND");

    const ownerVenues = await db
      .select({ id: venues.id, slug: venues.slug })
      .from(venues)
      .where(eq(venues.ownerId, id));
    const venueIds = ownerVenues.map((v) => v.id);

    // Check immutable historical records for both owner AND their venues
    const [ownerFin, ownerComm, ownerDispute, ownerCr] = await Promise.all([
      db
        .select({ id: financialLedger.id })
        .from(financialLedger)
        .where(eq(financialLedger.ownerId, id))
        .limit(1),
      db
        .select({ id: commissionLedger.id })
        .from(commissionLedger)
        .where(eq(commissionLedger.ownerId, id))
        .limit(1),
      db
        .select({ id: disputes.id })
        .from(disputes)
        .where(eq(disputes.ownerId, id))
        .limit(1),
      db
        .select({ id: changeRequests.id })
        .from(changeRequests)
        .where(eq(changeRequests.ownerId, id))
        .limit(1),
    ]);

    let venueBookingsExist = false;
    if (venueIds.length > 0) {
      const [vb] = await db
        .select({ id: marketplaceBookings.id })
        .from(marketplaceBookings)
        .where(inArray(marketplaceBookings.venueId, venueIds))
        .limit(1);
      venueBookingsExist = Boolean(vb);
    }

    if (
      venueBookingsExist ||
      ownerFin.length > 0 ||
      ownerComm.length > 0 ||
      ownerDispute.length > 0 ||
      ownerCr.length > 0
    ) {
      throw new AppError(
        "This owner has historical bookings, ledger entries, or disputes and cannot be permanently deleted. Disable the owner instead to revoke access while preserving records.",
        409,
        "HAS_HISTORICAL_RECORDS"
      );
    }

    await db.transaction(async (tx) => {
      // Cascade-delete empty venues (no bookings/ledgers/disputes)
      if (venueIds.length > 0) {
        await tx.delete(pricingHistory).where(inArray(pricingHistory.venueId, venueIds));
        await tx.delete(venuePricingRules).where(inArray(venuePricingRules.venueId, venueIds));
        await tx.delete(venueHolidays).where(inArray(venueHolidays.venueId, venueIds));
        await tx.delete(venueSchedules).where(inArray(venueSchedules.venueId, venueIds));
        await tx.delete(roleAssignments).where(inArray(roleAssignments.venueId, venueIds));
        await tx.delete(packages).where(inArray(packages.venueId, venueIds));
        await tx.delete(resources).where(inArray(resources.venueId, venueIds));
        await tx.delete(venues).where(inArray(venues.id, venueIds));
      }

      await tx.delete(roleAssignments).where(eq(roleAssignments.ownerId, id));
      await tx.delete(owners).where(eq(owners.id, id));

      // Remove linked adminUsers login if it's strictly an OWNER with no other references
      const [adminRow] = await tx
        .select({ id: adminUsers.id, role: adminUsers.role })
        .from(adminUsers)
        .where(eq(adminUsers.id, owner.adminUserId));

      if (adminRow && adminRow.role === "OWNER") {
        const [otherRef] = await tx
          .select({ id: pricingHistory.id })
          .from(pricingHistory)
          .where(eq(pricingHistory.actorAdminId, adminRow.id))
          .limit(1);
        const [otherBookingRef] = await tx
          .select({ id: marketplaceBookings.id })
          .from(marketplaceBookings)
          .where(
            or(
              eq(marketplaceBookings.approvedByAdminId, adminRow.id),
              eq(marketplaceBookings.collectedByAdminId, adminRow.id),
              eq(marketplaceBookings.checkedInByAdminId, adminRow.id),
              eq(marketplaceBookings.createdByAdminId, adminRow.id)
            )
          )
          .limit(1);

        if (!otherRef && !otherBookingRef) {
          await tx
            .delete(sessions)
            .where(
              and(
                eq(sessions.subjectType, "ADMIN"),
                eq(sessions.subjectId, adminRow.id)
              )
            );
          await tx
            .delete(deviceTokens)
            .where(
              and(
                eq(deviceTokens.subjectType, "ADMIN"),
                eq(deviceTokens.subjectId, adminRow.id)
              )
            );
          await tx.delete(adminUsers).where(eq(adminUsers.id, adminRow.id));
        } else {
          await tx
            .update(adminUsers)
            .set({ isActive: false, updatedAt: new Date() })
            .where(eq(adminUsers.id, adminRow.id));
        }
      }
    });

    await db.insert(auditLogs).values({
      actorType: "ADMIN",
      actorId: actor.id,
      actorLabel: `${actor.name} (${actor.role})`,
      action: "OWNER_DELETED",
      entityType: "OWNER",
      entityId: id,
      beforeJson: {
        businessName: owner.businessName,
        deletedVenues: ownerVenues.map((v) => v.slug),
      },
    });

    return NextResponse.json({
      deleted: true,
      deletedVenues: ownerVenues.map((v) => v.slug),
    });
  } catch (err) {
    return jsonError(err);
  }
}
