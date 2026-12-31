import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { consumeAdminActionToken } from "@/lib/admin-tokens";
import { AppError, assertSameOrigin, jsonError } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/utils";

const resetSchema = z.object({
  token: z.string().min(20).max(256),
  newPassword: z.string().min(10).max(128),
});

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const ip = getClientIp(req);
    const rl = await checkRateLimit(`admin-reset-pw:${ip}`, 10, 900, {
      failClosed: true,
    });
    if (!rl.allowed) {
      throw new AppError(
        rl.unavailable
          ? "Security rate limiter unavailable. Please retry shortly."
          : "Too many password reset attempts. Please wait and try again.",
        rl.unavailable ? 503 : 429,
        rl.unavailable ? "RATE_LIMIT_UNAVAILABLE" : "RATE_LIMITED"
      );
    }

    const body = resetSchema.parse(await req.json());
    const db = await getDb();
    const result = await consumeAdminActionToken(db, {
      rawToken: body.token,
      newPassword: body.newPassword,
      ip,
    });

    return NextResponse.json(
      { ok: true, purpose: result.purpose },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return jsonError(err);
  }
}
