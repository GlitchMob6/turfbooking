import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { pricingHistory, venuePricingRules } from "@/db/schema";
import { jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { assertVenuePermission } from "@/lib/marketplace/permissions";

const ruleSchema = z.object({
  dayType: z.enum(["WEEKDAY", "WEEKEND"]),
  startMinute: z.number().int().min(0).max(1410),
  endMinute: z.number().int().min(30).max(1440),
  ratePerHourPaise: z.number().int().min(10000).max(10_000_000),
  label: z.string().trim().min(2).max(60),
  isPeak: z.boolean().default(false),
  reason: z.string().trim().min(3).max(300),
});

export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    await assertVenuePermission(db, actor, id, "pricing.manage");

    const [rules, history] = await Promise.all([
      db
        .select()
        .from(venuePricingRules)
        .where(eq(venuePricingRules.venueId, id)),
      db
        .select()
        .from(pricingHistory)
        .where(eq(pricingHistory.venueId, id))
        .orderBy(desc(pricingHistory.createdAt))
        .limit(50),
    ]);
    return NextResponse.json({ rules, history });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    await assertVenuePermission(db, actor, id, "pricing.manage");

    const body = ruleSchema.parse(await req.json());
    const created = await db.transaction(async (tx) => {
      const [rule] = await tx
        .insert(venuePricingRules)
        .values({
          venueId: id,
          dayType: body.dayType,
          startMinute: body.startMinute,
          endMinute: body.endMinute,
          ratePerHourPaise: body.ratePerHourPaise,
          label: body.label,
          isPeak: body.isPeak,
        })
        .returning();

      await tx.insert(pricingHistory).values({
        venueId: id,
        pricingRuleId: rule!.id,
        actorAdminId: actor.id,
        actorRole: actor.role,
        previousJson: null,
        newJson: rule!,
        reason: body.reason,
      });

      return rule!;
    });

    return NextResponse.json({ rule: created }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
