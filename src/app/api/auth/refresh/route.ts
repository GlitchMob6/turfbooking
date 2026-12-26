import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { jsonError } from "@/lib/http";
import { rotateMobileRefreshToken } from "@/lib/marketplace/jwt";

const refreshSchema = z.object({
  refreshToken: z.string().min(16).max(512),
});

export async function POST(req: Request) {
  try {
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
