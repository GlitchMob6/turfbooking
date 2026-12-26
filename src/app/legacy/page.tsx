import { getDb } from "@/db";
import { getAvailabilityForDate } from "@/lib/bookings";
import { formatIstDate } from "@/lib/time";
import { BookingApp } from "@/components/booking/BookingApp";

export const dynamic = "force-dynamic";

/**
 * Legacy single-arena booking page preserved for backward compatibility.
 */
export default async function LegacyArenaPage() {
  const db = await getDb();
  const todayIst = formatIstDate(new Date());
  const initialAvailability = await getAvailabilityForDate(db, todayIst);

  return <BookingApp initialAvailability={initialAvailability} />;
}
