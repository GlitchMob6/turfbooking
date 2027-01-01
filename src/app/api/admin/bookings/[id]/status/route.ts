import { NextResponse } from "next/server";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { bookings, groundAllocations, payments, users } from "@/db/schema";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { adminStatusUpdateSchema } from "@/lib/validation";
import { invalidateAvailability } from "@/lib/cache";
import { writeAuditLog } from "@/lib/audit";
import {
  assertLegacyTurfPermission,
  type VenuePermission,
} from "@/lib/marketplace/permissions";
import { getClientIp } from "@/lib/utils";
import { AppError, assertSameOrigin, jsonError } from "@/lib/http";

const ACTION_PERMISSION: Record<
  "MARK_PAID" | "CHECK_IN" | "COMPLETE" | "NO_SHOW" | "CANCEL",
  VenuePermission
> = {
  MARK_PAID: "collections.record",
  CHECK_IN: "checkin.qr",
  COMPLETE: "collections.record",
  NO_SHOW: "noshow.mark",
  CANCEL: "bookings.manage",
};

const ALLOWED_SOURCE_STATUSES: Record<
  "MARK_PAID" | "CHECK_IN" | "COMPLETE" | "NO_SHOW" | "CANCEL",
  ReadonlyArray<typeof bookings.$inferSelect.status>
> = {
  MARK_PAID: ["HOLD", "CONFIRMED", "CHECKED_IN", "COMPLETED"],
  CHECK_IN: ["CONFIRMED"],
  COMPLETE: ["CONFIRMED", "CHECKED_IN"],
  NO_SHOW: ["CONFIRMED"],
  CANCEL: ["HOLD", "CONFIRMED", "CHECKED_IN"],
};

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    assertSameOrigin(req);
    const admin = await getCurrentAdmin();
    if (!admin) throw new AppError("Unauthorized", 401, "UNAUTHORIZED");

    const { id } = await context.params;
    const body = adminStatusUpdateSchema.parse(await req.json());
    const db = await getDb();

    const [existing] = await db.select().from(bookings).where(eq(bookings.id, id));
    if (!existing) throw new AppError("Booking not found.", 404, "NOT_FOUND");

    // Enforce multi-tenant venue scoping + action-specific permission
    await assertLegacyTurfPermission(
      db,
      { id: admin.id, role: admin.role },
      existing.turfId,
      ACTION_PERMISSION[body.action]
    );

    if (!ALLOWED_SOURCE_STATUSES[body.action].includes(existing.status)) {
      throw new AppError(
        `Cannot apply ${body.action} when booking is in status ${existing.status}.`,
        409,
        "INVALID_STATE_TRANSITION"
      );
    }

    if (body.action === "MARK_PAID" && existing.paymentStatus === "PAID") {
      throw new AppError("Booking is already marked paid.", 409, "ALREADY_PAID");
    }

    const now = new Date();
    const updated = await db.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(bookings)
        .where(eq(bookings.id, id))
        .for("update");
      if (!locked) throw new AppError("Booking not found.", 404, "NOT_FOUND");
      if (!ALLOWED_SOURCE_STATUSES[body.action].includes(locked.status)) {
        throw new AppError(
          `Cannot apply ${body.action} when booking is in status ${locked.status}.`,
          409,
          "INVALID_STATE_TRANSITION"
        );
      }
      if (body.action === "MARK_PAID" && locked.paymentStatus === "PAID") {
        throw new AppError("Booking is already marked paid.", 409, "ALREADY_PAID");
      }

      const before = {
        status: locked.status,
        paymentStatus: locked.paymentStatus,
        paymentMethod: locked.paymentMethod,
      };
      const updates: Partial<typeof bookings.$inferInsert> = { updatedAt: now };

      if (body.action === "MARK_PAID") {
        updates.paymentStatus = "PAID";
        if (body.paymentMethod) updates.paymentMethod = body.paymentMethod;
        if (locked.status === "HOLD") {
          updates.status = "CONFIRMED";
          updates.holdExpiresAt = null;
        }
        await tx.insert(payments).values({
          bookingId: locked.id,
          provider: "OFFLINE",
          amountPaise: locked.totalPaise,
          status: "CAPTURED",
          paidAt: now,
        });
      } else if (body.action === "CHECK_IN") {
        updates.status = "CHECKED_IN";
      } else if (body.action === "COMPLETE") {
        updates.status = "COMPLETED";
      } else if (body.action === "NO_SHOW") {
        updates.status = "NO_SHOW";
        await tx
          .update(groundAllocations)
          .set({ isActive: false })
          .where(eq(groundAllocations.bookingId, locked.id));
        if (locked.userId) {
          await tx
            .update(users)
            .set({ noShowCount: sql`${users.noShowCount} + 1` })
            .where(eq(users.id, locked.userId));
        }
      } else if (body.action === "CANCEL") {
        updates.status = "CANCELLED";
        updates.cancelledAt = now;
        updates.cancelledReason = body.reason || `Cancelled by ${admin.name}`;
        await tx
          .update(groundAllocations)
          .set({ isActive: false })
          .where(eq(groundAllocations.bookingId, locked.id));
      }

      const [row] = await tx
        .update(bookings)
        .set(updates)
        .where(eq(bookings.id, locked.id))
        .returning();

      await writeAuditLog(tx as unknown as typeof db, {
        actorType: "ADMIN",
        actorId: admin.id,
        actorLabel: `${admin.name} (${admin.role})`,
        action: `BOOKING_${body.action}`,
        entityType: "booking",
        entityId: locked.id,
        beforeJson: before,
        afterJson: {
          status: row!.status,
          paymentStatus: row!.paymentStatus,
          paymentMethod: row!.paymentMethod,
          reason: body.reason,
        },
        ip: getClientIp(req),
      });

      return row!;
    });

    await invalidateAvailability(existing.businessDate);
    return NextResponse.json({ booking: updated });
  } catch (err) {
    return jsonError(err);
  }
}
