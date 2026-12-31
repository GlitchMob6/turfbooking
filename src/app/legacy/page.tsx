import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { getAvailabilityForDate } from "@/lib/bookings";
import { isLegacyRoutesEnabled } from "@/lib/env";
import { formatIstDate } from "@/lib/time";
import { BookingApp } from "@/components/booking/BookingApp";

export const dynamic = "force-dynamic";

/**
 * Legacy single-arena booking page preserved for backward compatibility.
 * Gated behind LEGACY_ROUTES_ENABLED=false in production (Approved Decision #5).
 */
export default async function LegacyArenaPage() {
  if (!isLegacyRoutesEnabled()) {
    notFound();
  }
  const db = await getDb();
  const todayIst = formatIstDate(new Date());
  const initialAvailability = await getAvailabilityForDate(db, todayIst);

  return <BookingApp initialAvailability={initialAvailability} />;
}
