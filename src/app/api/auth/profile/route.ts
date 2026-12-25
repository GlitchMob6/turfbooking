import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { profileUpdateSchema } from "@/lib/validation";
import { AppError, assertSameOrigin, jsonError } from "@/lib/http";

export async function PATCH(req: Request) {
  try {
    assertSameOrigin(req);
    const user = await getCurrentUser();
    if (!user) throw new AppError("Please sign in first.", 401, "UNAUTHORIZED");

    const body = profileUpdateSchema.parse(await req.json());
    const db = await getDb();

    const [updated] = await db
      .update(users)
      .set({ username: body.username, updatedAt: new Date() })
      .where(eq(users.id, user.id))
      .returning();

    return NextResponse.json({
      user: {
        id: updated!.id,
        phoneE164: updated!.phoneE164,
        username: updated!.username,
      },
    });
  } catch (err) {
    return jsonError(err);
  }
}
