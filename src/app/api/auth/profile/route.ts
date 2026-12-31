import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { requireCustomerAuth } from "@/lib/marketplace/auth-guard";
import { profileUpdateSchema } from "@/lib/validation";
import { jsonError } from "@/lib/http";

export async function PATCH(req: Request) {
  try {
    const db = await getDb();
    // Auth layer enforces Same-Origin CSRF strictly for cookie-authenticated mutations.
    const user = await requireCustomerAuth(req, db);
    const body = profileUpdateSchema.parse(await req.json());

    const [updated] = await db
      .update(users)
      .set({ username: body.username, updatedAt: new Date() })
      .where(eq(users.id, user.id))
      .returning();

    return NextResponse.json({
      user: {
        id: updated!.id,
        role: "CUSTOMER",
        phoneE164: updated!.phoneE164,
        email: updated!.email,
        avatarUrl: updated!.avatarUrl,
        authProvider: updated!.authProvider,
        username: updated!.username,
        needsUsername: !updated!.username,
        needsPhone: !updated!.phoneE164,
      },
    });
  } catch (err) {
    return jsonError(err);
  }
}
