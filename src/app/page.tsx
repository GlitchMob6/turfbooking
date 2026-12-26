import { getDb } from "@/db";
import { searchPublicVenues } from "@/lib/marketplace/discovery-service";
import { BytHeader } from "@/components/marketplace/BytHeader";
import { DiscoveryClient } from "@/components/marketplace/DiscoveryClient";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const db = await getDb();
  const result = await searchPublicVenues(db, { sort: "rating_desc", limit: 50 });

  return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <BytHeader />
      <DiscoveryClient initialVenues={result.items} />
    </div>
  );
}
