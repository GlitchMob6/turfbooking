import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { recordOwnerCommissionSettlement } from "@/lib/marketplace/receipts-disputes";

const settleSchema = z.object({
  amountPaise: z.number().int().positive(),
  referenceNote: z.string().trim().min(3).max(300),
});

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    const body = settleSchema.parse(await req.json());
    const entry = await recordOwnerCommissionSettlement(db, actor, {
      ownerId: id,
      amountPaise: body.amountPaise,
      referenceNote: body.referenceNote,
    });
    return NextResponse.json({ entry }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
