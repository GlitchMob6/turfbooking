import { NextResponse } from "next/server";
import { clearAdminSessionCookie, revokeCurrentAdminSession } from "@/lib/admin-auth";
import { assertSameOrigin, jsonError } from "@/lib/http";

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    await revokeCurrentAdminSession();
    await clearAdminSessionCookie();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return jsonError(err);
  }
}
