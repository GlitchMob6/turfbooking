import { NextResponse } from "next/server";
import { clearUserSessionCookie, revokeCurrentUserSession } from "@/lib/auth";
import { assertSameOrigin, jsonError } from "@/lib/http";

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    await revokeCurrentUserSession();
    await clearUserSessionCookie();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return jsonError(err);
  }
}
