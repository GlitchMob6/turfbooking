import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { expireOverdueHolds } from "@/lib/bookings";
import { getCronSecret } from "@/lib/env";
import { safeEqualHex } from "@/lib/crypto";

async function handle(req: Request) {
  const auth = req.headers.get("authorization") || "";
  const expected = `Bearer ${getCronSecret()}`;
  if (!safeEqualHex(auth, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = await getDb();
  const result = await expireOverdueHolds(db);
  return NextResponse.json({ ok: true, ...result });
}

export const GET = handle;
export const POST = handle;
