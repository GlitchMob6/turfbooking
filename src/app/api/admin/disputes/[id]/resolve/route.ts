import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { resolveDispute } from "@/lib/marketplace/receipts-disputes";

const resolveSchema = z.object({
  outcome: z.enum(["RESOLVED_NO_ADJUSTMENT", "RESOLVED_ADJUSTED"]),
  resolutionNote: z.string().trim().min(5).max(1000),
  financialAdjustmentPaise: z.number().int().optional(),
  commissionAdjustmentPaise: z.number().int().optional(),
});

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    const body = resolveSchema.parse(await req.json());
    const dispute = await resolveDispute(db, actor, {
      disputeId: id,
      outcome: body.outcome,
      resolutionNote: body.resolutionNote,
      financialAdjustmentPaise: body.financialAdjustmentPaise,
      commissionAdjustmentPaise: body.commissionAdjustmentPaise,
    });
    return NextResponse.json({ dispute });
  } catch (err) {
    return jsonError(err);
  }
}
