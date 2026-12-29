import { getDb } from "@/db";
import { searchPublicVenues } from "@/lib/marketplace/discovery-service";
import { getVenueAvailabilitySummaries } from "@/lib/marketplace/featured-slots";
import { BytHeader } from "@/components/marketplace/BytHeader";
import { DiscoveryClient } from "@/components/marketplace/DiscoveryClient";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const db = await getDb();
  const result = await searchPublicVenues(db, { sort: "rating_desc", limit: 50 });
  const availabilityByVenue = await getVenueAvailabilitySummaries(db, result.items);

  return (
    <div className="min-h-screen bg-[#F7F8FA]">
      <BytHeader />
      <DiscoveryClient
        initialVenues={result.items}
        availabilityByVenue={availabilityByVenue}
        defaultCity="Nashik"
      />
    </div>
  );
}
