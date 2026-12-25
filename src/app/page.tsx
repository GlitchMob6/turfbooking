import { getDb } from "@/db";
import { getAvailabilityForDate } from "@/lib/bookings";
import { formatIstDate } from "@/lib/time";
import { BookingApp } from "@/components/booking/BookingApp";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const db = await getDb();
  const todayIst = formatIstDate(new Date());
  const initialAvailability = await getAvailabilityForDate(db, todayIst);

  return <BookingApp initialAvailability={initialAvailability} />;
}
