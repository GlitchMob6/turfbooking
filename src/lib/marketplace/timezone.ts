/**
 * Venue-timezone-aware calendar & time helpers for Bookyourplace (BYT).
 * Never hardcodes Asia/Kolkata globally — always uses the venue's IANA timezone
 * (defaulting to Asia/Kolkata only when a venue explicitly uses it).
 */

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function isValidIanaTimezone(timezone: string): boolean {
  try {
    Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

export function getLocalParts(
  date: Date,
  timezone: string
): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dateStr: string;
  minutesOfDay: number;
} {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== "literal") {
      map[p.type] = Number(p.value);
    }
  }
  const hour = (map.hour ?? 0) === 24 ? 0 : (map.hour ?? 0);
  const year = map.year ?? 1970;
  const month = map.month ?? 1;
  const day = map.day ?? 1;
  const minute = map.minute ?? 0;
  const second = map.second ?? 0;

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dateStr: `${year}-${pad2(month)}-${pad2(day)}`,
    minutesOfDay: hour * 60 + minute,
  };
}

/**
 * Computes timezone offset in milliseconds (local - UTC) at a given UTC instant.
 */
export function getTimezoneOffsetMs(date: Date, timezone: string): number {
  const p = getLocalParts(date, timezone);
  const localAsUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const truncatedUtcMs = Math.floor(date.getTime() / 1000) * 1000;
  return localAsUtcMs - truncatedUtcMs;
}

/**
 * Formats a UTC instant into YYYY-MM-DD in the venue's IANA timezone.
 */
export function formatDateInTimezone(date: Date, timezone: string): string {
  return getLocalParts(date, timezone).dateStr;
}

/**
 * Adds integer calendar days to a YYYY-MM-DD string.
 */
export function addCalendarDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + days));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

/**
 * Returns day-of-week (0 = Sun .. 6 = Sat) for a YYYY-MM-DD date string.
 */
export function getDayOfWeekForDate(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
}

export function isWeekendDate(dateStr: string): boolean {
  const dow = getDayOfWeekForDate(dateStr);
  return dow === 0 || dow === 6;
}

/**
 * Converts a venue-local calendar date (YYYY-MM-DD) + minutes from local midnight
 * (supports >= 1440 for cross-midnight schedules) into an exact UTC Date.
 */
export function venueLocalMinuteToUtc(
  businessDate: string,
  minuteFromLocalMidnight: number,
  timezone: string
): Date {
  const [y, m, d] = businessDate.split("-").map(Number);
  const approxUtcMs = Date.UTC(y!, m! - 1, d!, 0, minuteFromLocalMidnight, 0);
  // Two-pass offset refinement handles DST transitions cleanly (e.g. America/New_York)
  const firstOffset = getTimezoneOffsetMs(new Date(approxUtcMs), timezone);
  const refinedUtcMs = approxUtcMs - firstOffset;
  const secondOffset = getTimezoneOffsetMs(new Date(refinedUtcMs), timezone);
  return new Date(approxUtcMs - secondOffset);
}

/**
 * Computes offset minutes from a venue's opening time on businessDate for a UTC instant.
 */
export function utcToVenueScheduleOffset(
  businessDate: string,
  openMinuteOfDay: number,
  instant: Date,
  timezone: string
): number {
  const openUtc = venueLocalMinuteToUtc(businessDate, openMinuteOfDay, timezone);
  return Math.round((instant.getTime() - openUtc.getTime()) / 60000);
}

/**
 * Checks if a venue's businessDate falls within [today, today + advanceBookingDays]
 * in the venue's local timezone (including cross-midnight late-night grace for yesterday).
 */
export function isWithinAdvanceBookingWindow(params: {
  businessDate: string;
  timezone: string;
  advanceBookingDays: number;
  openMinuteOfDay: number;
  totalOperatingMinutes: number;
  now?: Date;
}): boolean {
  const now = params.now ?? new Date();
  const todayLocal = formatDateInTimezone(now, params.timezone);
  const maxDate = addCalendarDays(todayLocal, params.advanceBookingDays);

  if (params.businessDate >= todayLocal && params.businessDate <= maxDate) {
    return true;
  }

  // Late-night cross-midnight grace window for yesterday's unended operating window
  const yesterday = addCalendarDays(todayLocal, -1);
  if (params.businessDate === yesterday) {
    const yesterdayEnd = venueLocalMinuteToUtc(
      yesterday,
      params.openMinuteOfDay + params.totalOperatingMinutes,
      params.timezone
    );
    return now.getTime() < yesterdayEnd.getTime();
  }

  return false;
}

export function computeHoursUntilStart(startAt: Date, now: Date = new Date()): number {
  return (startAt.getTime() - now.getTime()) / (60 * 60 * 1000);
}
