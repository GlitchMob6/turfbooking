import { NextResponse } from "next/server";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { bookings, groundAllocations, payments, users } from "@/db/schema";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { adminStatusUpdateSchema } from "@/lib/validation";
import { invalidateAvailability } from "@/lib/cache";
import { writeAuditLog } from "@/lib/audit";
import { getClientIp } from "@/lib/utils";
import { AppError, assertSameOrigin, jsonError } from "@/lib/http";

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

    const now = new Date();
    const updated = await db.transaction(async (tx) => {
      const before = {
        status: existing.status,
        paymentStatus: existing.paymentStatus,
        paymentMethod: existing.paymentMethod,
      };
      const updates: Partial<typeof bookings.$inferInsert> = { updatedAt: now };

      if (body.action === "MARK_PAID") {
        updates.paymentStatus = "PAID";
        if (body.paymentMethod) updates.paymentMethod = body.paymentMethod;
        if (existing.status === "HOLD") {
          updates.status = "CONFIRMED";
          updates.holdExpiresAt = null;
        }
        await tx.insert(payments).values({
          bookingId: existing.id,
          provider: "OFFLINE",
          amountPaise: existing.totalPaise,
          status: "CAPTURED",
          paidAt: now,
        });
      } else if (body.action === "CHECK_IN") {
        if (!["CONFIRMED", "CHECKED_IN"].includes(existing.status)) {
          throw new AppError("Only confirmed bookings can check in.", 400, "INVALID_TRANSITION");
        }
        updates.status = "CHECKED_IN";
      } else if (body.action === "COMPLETE") {
        updates.status = "COMPLETED";
      } else if (body.action === "NO_SHOW") {
        updates.status = "NO_SHOW";
        await tx
          .update(groundAllocations)
          .set({ isActive: false })
          .where(eq(groundAllocations.bookingId, existing.id));
        if (existing.userId) {
          await tx
            .update(users)
            .set({ noShowCount: sql`${users.noShowCount} + 1` })
            .where(eq(users.id, existing.userId));
        }
      } else if (body.action === "CANCEL") {
        updates.status = "CANCELLED";
        updates.cancelledAt = now;
        updates.cancelledReason = body.reason || `Cancelled by ${admin.name}`;
        await tx
          .update(groundAllocations)
          .set({ isActive: false })
          .where(eq(groundAllocations.bookingId, existing.id));
      }

      const [row] = await tx
        .update(bookings)
        .set(updates)
        .where(eq(bookings.id, existing.id))
        .returning();

      await writeAuditLog(tx as unknown as typeof db, {
        actorType: "ADMIN",
        actorId: admin.id,
        actorLabel: `${admin.name} (${admin.role})`,
        action: `BOOKING_${body.action}`,
        entityType: "booking",
        entityId: existing.id,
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
