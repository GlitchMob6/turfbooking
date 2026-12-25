import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { getDb } from "@/db";
import { auditLogs } from "@/db/schema";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { AppError, jsonError } from "@/lib/http";

export async function GET(req: Request) {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) throw new AppError("Unauthorized", 401, "UNAUTHORIZED");
    if (admin.role !== "SUPER_ADMIN") {
      throw new AppError("Only Super Admin can view audit logs.", 403, "FORBIDDEN");
    }

    const { searchParams } = new URL(req.url);
    const limit = Math.min(200, Math.max(10, Number(searchParams.get("limit") || 100)));

    const db = await getDb();
    const logs = await db
      .select()
      .from(auditLogs)
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit);

    return NextResponse.json({ logs });
  } catch (err) {
    return jsonError(err);
  }
}
