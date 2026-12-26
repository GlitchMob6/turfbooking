import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { getPublicVenueDetail } from "@/lib/marketplace/discovery-service";
import { BytHeader } from "@/components/marketplace/BytHeader";
import { VenueDetailClient } from "@/components/marketplace/VenueDetailClient";

export const dynamic = "force-dynamic";

export default async function VenueDetailPage(ctx: {
  params: Promise<{ idOrSlug: string }>;
}) {
  const { idOrSlug } = await ctx.params;
  const db = await getDb();

  let detail;
  try {
    detail = await getPublicVenueDetail(db, idOrSlug);
  } catch {
    notFound();
  }

  return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <BytHeader />
      <VenueDetailClient
        venue={detail.venue}
        packages={detail.packages}
        recentReviews={detail.recentReviews}
      />
    </div>
  );
}
