import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { AppError, jsonError } from "@/lib/http";
import { requireAdminActorAuth } from "@/lib/marketplace/auth-guard";
import { resolveGoogleMapsLocation } from "@/lib/marketplace/maps-resolver";
import { checkRateLimit } from "@/lib/rate-limit";

const resolveSchema = z.object({
  url: z.string().trim().url("Enter a valid Google Maps link.").max(1024),
});

export async function POST(req: Request) {
  try {
    const db = await getDb();
    const actor = await requireAdminActorAuth(req, db);
    if (actor.role !== "SUPER_ADMIN" && actor.role !== "OWNER") {
      throw new AppError("Permission denied.", 403, "PERMISSION_DENIED");
    }

    const rl = await checkRateLimit(`maps-resolve:${actor.id}`, 30, 600);
    if (!rl.allowed) {
      throw new AppError(
        "Too many location lookups. Please wait a moment.",
        429,
        "RATE_LIMITED"
      );
    }

    const body = resolveSchema.parse(await req.json());
    const result = await resolveGoogleMapsLocation(body.url);
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
