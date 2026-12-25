import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { systemSettings } from "@/db/schema";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { getSystemSettings, invalidateSettingsCache } from "@/lib/settings";
import { settingsUpdateSchema } from "@/lib/validation";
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
      throw new AppError("Only Super Admin can view system settings.", 403, "FORBIDDEN");
    }
    const db = await getDb();
    const settings = await getSystemSettings(db);
    return NextResponse.json({ settings });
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
      throw new AppError("Only Super Admin can update settings.", 403, "FORBIDDEN");
    }

    const body = settingsUpdateSchema.parse(await req.json());
    const db = await getDb();
    const before = await getSystemSettings(db);
    const now = new Date();

    await db.transaction(async (tx) => {
      for (const [key, value] of Object.entries(body)) {
        if (value === undefined) continue;
        const [existing] = await tx
          .select()
          .from(systemSettings)
          .where(eq(systemSettings.key, key));
        if (existing) {
          await tx
            .update(systemSettings)
            .set({ value, updatedByAdminId: admin.id, updatedAt: now })
            .where(eq(systemSettings.key, key));
        } else {
          await tx
            .insert(systemSettings)
            .values({ key, value, updatedByAdminId: admin.id, updatedAt: now });
        }
      }

      await writeAuditLog(tx as unknown as typeof db, {
        actorType: "ADMIN",
        actorId: admin.id,
        actorLabel: `${admin.name} (${admin.role})`,
        action: "SETTINGS_UPDATED",
        entityType: "system_settings",
        beforeJson: before,
        afterJson: body,
        ip: getClientIp(req),
      });
    });

    await invalidateSettingsCache();
    const dates = getBookableDates(new Date(), 10);
    await Promise.all(dates.map((d) => invalidateAvailability(d.date)));

    const updated = await getSystemSettings(db, { bypassCache: true });
    return NextResponse.json({ settings: updated });
  } catch (err) {
    return jsonError(err);
  }
}
