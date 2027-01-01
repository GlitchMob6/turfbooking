import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { getPublicVenueDetail } from "@/lib/marketplace/discovery-service";
import { BytHeader } from "@/components/marketplace/BytHeader";
import { VenueDetailClient } from "@/components/marketplace/VenueDetailClient";

export const dynamic = "force-dynamic";

export default async function VenueDetailPage(ctx: {
  params: Promise<{ idOrSlug: string }>;
  searchParams: Promise<{ date?: string; pkg?: string; slot?: string }>;
}) {
  const { idOrSlug } = await ctx.params;
  const query = await ctx.searchParams;
  const db = await getDb();

  let detail;
  try {
    detail = await getPublicVenueDetail(db, idOrSlug);
  } catch {
    notFound();
  }

  return (
    <div className="min-h-screen bg-[#F7F8FA]">
      <BytHeader />
      <VenueDetailClient
        venue={detail.venue}
        packages={detail.packages}
        schedules={detail.schedules.map((s) => ({
          dayOfWeek: s.dayOfWeek,
          openMinuteOfDay: s.openMinuteOfDay,
          totalOperatingMinutes: s.totalOperatingMinutes,
          isClosed: s.isClosed,
        }))}
        holidays={detail.holidays.map((h) => ({
          id: h.id,
          holidayDate: h.holidayDate,
          reason: h.reason,
          isFullDay: h.isFullDay,
          startAt: h.startAt ? h.startAt.toISOString() : null,
          endAt: h.endAt ? h.endAt.toISOString() : null,
        }))}
        recentReviews={detail.recentReviews}
        initialDate={query.date}
        initialPkgId={query.pkg}
        initialSlotIso={query.slot}
      />
    </div>
  );
}
