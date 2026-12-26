import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { jsonError } from "@/lib/http";
import { searchPublicVenues } from "@/lib/marketplace/discovery-service";

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const numOrUndef = (v: string | null) => {
      if (!v) return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };
    const amenitiesRaw = url.searchParams.get("amenities");
    const db = await getDb();
    const result = await searchPublicVenues(db, {
      q: url.searchParams.get("q") ?? undefined,
      city: url.searchParams.get("city") ?? undefined,
      locality: url.searchParams.get("locality") ?? undefined,
      sport: url.searchParams.get("sport") ?? undefined,
      minRating: numOrUndef(url.searchParams.get("minRating")),
      amenities: amenitiesRaw
        ? amenitiesRaw.split(",").map((s) => s.trim()).filter(Boolean)
        : undefined,
      lat: numOrUndef(url.searchParams.get("lat")),
      lng: numOrUndef(url.searchParams.get("lng")),
      sort: url.searchParams.get("sort") ?? "rating_desc",
      page: numOrUndef(url.searchParams.get("page")) ?? 1,
      limit: numOrUndef(url.searchParams.get("limit")) ?? 20,
    });
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
