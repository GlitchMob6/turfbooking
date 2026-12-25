import { NextResponse } from "next/server";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { jsonError } from "@/lib/http";

export async function GET() {
  try {
    const admin = await getCurrentAdmin();
    return NextResponse.json({ admin });
  } catch (err) {
    return jsonError(err);
  }
}
