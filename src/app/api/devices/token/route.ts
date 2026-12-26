import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { deviceTokens } from "@/db/schema";
import { AppError, jsonError } from "@/lib/http";
import { tryVerifyBearerFromRequest } from "@/lib/marketplace/jwt";

const registerSchema = z.object({
  fcmToken: z.string().min(16).max(512),
  platform: z.enum(["android", "ios", "web"]).default("android"),
  appVersion: z.string().max(40).optional(),
});

const removeSchema = z.object({
  fcmToken: z.string().min(16).max(512),
});

export async function POST(req: Request) {
  try {
    const bearer = await tryVerifyBearerFromRequest(req);
    if (!bearer) {
      throw new AppError("Bearer token required.", 401, "UNAUTHORIZED");
    }
    const body = registerSchema.parse(await req.json());
    const db = await getDb();
    const subjectType = bearer.role === "CUSTOMER" ? "USER" : "ADMIN";
    const now = new Date();

    const [existing] = await db
      .select({ id: deviceTokens.id })
      .from(deviceTokens)
      .where(eq(deviceTokens.fcmToken, body.fcmToken));

    if (existing) {
      await db
        .update(deviceTokens)
        .set({
          subjectType,
          subjectId: bearer.sub,
          platform: body.platform,
          appVersion: body.appVersion ?? null,
          lastSeenAt: now,
        })
        .where(eq(deviceTokens.id, existing.id));
    } else {
      await db.insert(deviceTokens).values({
        subjectType,
        subjectId: bearer.sub,
        fcmToken: body.fcmToken,
        platform: body.platform,
        appVersion: body.appVersion ?? null,
        lastSeenAt: now,
      });
    }

    return NextResponse.json({ registered: true });
  } catch (err) {
    return jsonError(err);
  }
}

export async function DELETE(req: Request) {
  try {
    const bearer = await tryVerifyBearerFromRequest(req);
    if (!bearer) {
      throw new AppError("Bearer token required.", 401, "UNAUTHORIZED");
    }
    const body = removeSchema.parse(await req.json());
    const db = await getDb();
    await db
      .delete(deviceTokens)
      .where(
        and(
          eq(deviceTokens.fcmToken, body.fcmToken),
          eq(deviceTokens.subjectId, bearer.sub)
        )
      );
    return NextResponse.json({ removed: true });
  } catch (err) {
    return jsonError(err);
  }
}
