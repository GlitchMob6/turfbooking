import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { AppError, jsonError } from "@/lib/http";
import { rotateMobileRefreshToken } from "@/lib/marketplace/jwt";
import { checkRateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/utils";

const refreshSchema = z.object({
  refreshToken: z.string().min(16).max(512),
});

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const rl = await checkRateLimit(`auth-refresh:${ip}`, 60, 900, {
      failClosed: true,
    });
    if (!rl.allowed) {
      throw new AppError(
        rl.unavailable
          ? "Security rate limiter unavailable. Please retry shortly."
          : "Too many token refresh attempts. Please wait and try again.",
        rl.unavailable ? 503 : 429,
        rl.unavailable ? "RATE_LIMIT_UNAVAILABLE" : "RATE_LIMITED"
      );
    }

    const body = refreshSchema.parse(await req.json());
    const db = await getDb();
    const tokens = await rotateMobileRefreshToken(db, {
      refreshToken: body.refreshToken,
    });
    return NextResponse.json(tokens);
  } catch (err) {
    return jsonError(err);
  }
}
