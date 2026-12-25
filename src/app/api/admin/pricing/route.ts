import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { pricingRules, turfs } from "@/db/schema";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { pricingUpdateSchema } from "@/lib/validation";
import { writeAuditLog } from "@/lib/audit";
import { getBookableDates } from "@/lib/time";
import { invalidateAvailability } from "@/lib/cache";
import { getClientIp } from "@/lib/utils";
import { AppError, assertSameOrigin, jsonError } from "@/lib/http";

export async function GET() {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) throw new AppError("Unauthorized", 401, "UNAUTHORIZED");
    if (admin.role !== "SUPER_ADMIN") {
      throw new AppError("Only Super Admin can manage pricing.", 403, "FORBIDDEN");
    }

    const db = await getDb();
    const [turfRows, ruleRows] = await Promise.all([
      db.select().from(turfs).orderBy(asc(turfs.sortOrder)),
      db.select().from(pricingRules).orderBy(asc(pricingRules.startMinute)),
    ]);

    return NextResponse.json({
      turfs: turfRows.map((t) => ({
        ...t,
        fullTurfMultiplier: Number(t.fullTurfMultiplier),
        rules: ruleRows.filter((r) => r.turfId === t.id),
      })),
    });
  } catch (err) {
    return jsonError(err);
  }
}

export async function PUT(req: Request) {
  try {
    assertSameOrigin(req);
    const admin = await getCurrentAdmin();
    if (!admin) throw new AppError("Unauthorized", 401, "UNAUTHORIZED");
    if (admin.role !== "SUPER_ADMIN") {
      throw new AppError("Only Super Admin can update pricing.", 403, "FORBIDDEN");
    }

    const body = pricingUpdateSchema.parse(await req.json());
    const db = await getDb();

    const [turf] = await db.select().from(turfs).where(eq(turfs.id, body.turfId));
    if (!turf) throw new AppError("Turf not found.", 404, "TURF_NOT_FOUND");

    await db.transaction(async (tx) => {
      const before = await tx
        .select()
        .from(pricingRules)
        .where(eq(pricingRules.turfId, turf.id));

      await tx
        .update(turfs)
        .set({ fullTurfMultiplier: body.fullTurfMultiplier.toFixed(2) })
        .where(eq(turfs.id, turf.id));

      await tx.delete(pricingRules).where(eq(pricingRules.turfId, turf.id));
      await tx.insert(pricingRules).values(
        body.rules.map((r) => ({
          turfId: turf.id,
          dayType: r.dayType,
          startMinute: r.startMinute,
          endMinute: r.endMinute,
          ratePerHourPaise: r.ratePerHourPaise,
          label: r.label,
          isPeak: r.isPeak,
          isActive: r.isActive,
        }))
      );

      await writeAuditLog(tx as unknown as typeof db, {
        actorType: "ADMIN",
        actorId: admin.id,
        actorLabel: `${admin.name} (${admin.role})`,
        action: "PRICING_UPDATED",
        entityType: "turf",
        entityId: turf.id,
        beforeJson: {
          fullTurfMultiplier: turf.fullTurfMultiplier,
          rules: before,
        },
        afterJson: {
          fullTurfMultiplier: body.fullTurfMultiplier,
          rules: body.rules,
        },
        ip: getClientIp(req),
      });
    });

    // Flush availability cache for upcoming bookable dates so new rates show immediately
    const dates = getBookableDates(new Date(), 10);
    await Promise.all(dates.map((d) => invalidateAvailability(d.date)));

    return NextResponse.json({ ok: true });
  } catch (err) {
    return jsonError(err);
  }
}
