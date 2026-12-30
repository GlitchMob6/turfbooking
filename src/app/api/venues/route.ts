import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { jsonError } from "@/lib/http";
import { searchPublicVenues } from "@/lib/marketplace/discovery-service";
import { getVenueAvailabilitySummaries } from "@/lib/marketplace/featured-slots";

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const numOrUndef = (v: string | null) => {
      if (!v) return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };
    const amenitiesRaw = url.searchParams.get("amenities");
    const includeQuickSlots = url.searchParams.get("includeQuickSlots") === "true";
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

    if (includeQuickSlots && result.items.length > 0) {
      const summaries = await getVenueAvailabilitySummaries(db, result.items);
      return NextResponse.json(
        {
          ...result,
          items: result.items.map((item) => ({
            ...item,
            openCountToday: summaries[item.id]?.openCountToday ?? 0,
            quickSlots: summaries[item.id]?.quickSlots ?? [],
          })),
        },
        {
          headers: {
            "Cache-Control": "public, s-maxage=15, stale-while-revalidate=45",
          },
        }
      );
    }

    return NextResponse.json(result, {
      headers: {
        "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60",
      },
    });
  } catch (err) {
    return jsonError(err);
  }
}
