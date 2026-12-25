import { APP_CONFIG } from "./config";

const IST_OFFSET_MS = APP_CONFIG.istOffsetMinutes * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type SlotDefinition = {
  offsetMinutes: number; // 0 .. 1170 from 05:30 AM
  startAtIso: string;
  endAtIso: string;
  startLabel: string; // e.g. "05:30 AM"
  endLabel: string; // e.g. "06:00 AM"
  isNextDay: boolean; // true for 00:00..01:30
};

export interface BookableDateInfo {
  date: string; // YYYY-MM-DD (business date)
  dayShort: string; // "Fri"
  dayNum: string; // "25"
  monthShort: string; // "Dec"
  label: string; // "Today" | "Tomorrow" | "Sun, 27 Dec"
  isWeekend: boolean;
  isLateNightGrace: boolean; // true when exposing yesterday's remaining 00:00–01:30
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Formats a JS Date into YYYY-MM-DD in IST (+05:30).
 */
export function formatIstDate(date: Date): string {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = pad2(ist.getUTCMonth() + 1);
  const d = pad2(ist.getUTCDate());
  return `${y}-${m}-${d}`;
}

/**
 * Adds integer days to a YYYY-MM-DD string (timezone-independent calendar arithmetic).
 */
export function addCalendarDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + days));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

/**
 * Returns day-of-week (0 = Sun, 6 = Sat) for a YYYY-MM-DD IST business date.
 */
export function getDayOfWeekIst(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
}

export function isWeekendBusinessDate(dateStr: string): boolean {
  const dow = getDayOfWeekIst(dateStr);
  return dow === 0 || dow === 6; // Sat & Sun
}

/**
 * Minutes since midnight in IST for a given Date.
 */
export function getIstMinutesOfDay(date: Date): number {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

/**
 * Converts a business date + offset minutes from 05:30 AM into a UTC Date.
 */
export function businessOffsetToDate(businessDate: string, offsetMinutes: number): Date {
  const [y, m, d] = businessDate.split("-").map(Number);
  const utcMidnightMs = Date.UTC(y!, m! - 1, d!) - IST_OFFSET_MS;
  const openMs = utcMidnightMs + APP_CONFIG.openMinuteOfDay * 60 * 1000;
  return new Date(openMs + offsetMinutes * 60 * 1000);
}

/**
 * Returns the business date that owns a given UTC timestamp.
 * Hours 00:00..01:29 IST belong to the PREVIOUS calendar day's business date.
 */
export function timestampToBusinessDate(date: Date): string {
  const calendarDate = formatIstDate(date);
  const minutes = getIstMinutesOfDay(date);
  const closeAfterMidnight =
    APP_CONFIG.openMinuteOfDay + APP_CONFIG.totalOperatingMinutes - 1440; // 90 min (01:30 AM)
  if (minutes < closeAfterMidnight) {
    return addCalendarDays(calendarDate, -1);
  }
  return calendarDate;
}

/**
 * Computes offset minutes from 05:30 AM for a given UTC Date relative to its businessDate.
 */
export function dateToBusinessOffset(businessDate: string, date: Date): number {
  const openAt = businessOffsetToDate(businessDate, 0);
  return Math.round((date.getTime() - openAt.getTime()) / 60000);
}

/**
 * Formats a minute-of-day (0..1530) as "05:30 AM" / "12:30 AM".
 */
export function formatMinuteLabel(totalMinutesFromMidnight: number): string {
  const wrapped = ((totalMinutesFromMidnight % 1440) + 1440) % 1440;
  const h24 = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  const suffix = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${pad2(h12)}:${pad2(m)} ${suffix}`;
}

export function formatIstTimeLabel(date: Date): string {
  return formatMinuteLabel(getIstMinutesOfDay(date));
}

export function formatIstDateDisplay(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!, 6, 0, 0));
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "Asia/Kolkata",
  }).format(dt);
}

/**
 * Generates all 40 half-hour slots for a business day (05:30 AM -> 01:30 AM next morning).
 */
export function buildBusinessDaySlots(businessDate: string): SlotDefinition[] {
  const slots: SlotDefinition[] = [];
  for (
    let offset = 0;
    offset < APP_CONFIG.totalOperatingMinutes;
    offset += APP_CONFIG.slotStepMinutes
  ) {
    const startAt = businessOffsetToDate(businessDate, offset);
    const endAt = businessOffsetToDate(businessDate, offset + APP_CONFIG.slotStepMinutes);
    const startMin = APP_CONFIG.openMinuteOfDay + offset;
    const endMin = startMin + APP_CONFIG.slotStepMinutes;
    slots.push({
      offsetMinutes: offset,
      startAtIso: startAt.toISOString(),
      endAtIso: endAt.toISOString(),
      startLabel: formatMinuteLabel(startMin),
      endLabel: formatMinuteLabel(endMin),
      isNextDay: startMin >= 1440,
    });
  }
  return slots;
}

/**
 * Returns the 5-day rolling bookable dates (today + daysAhead, rolling at 00:00 IST).
 * Between 00:00 and 01:30 IST, also includes yesterday as a "Late Night" grace entry.
 */
export function getBookableDates(
  now: Date = new Date(),
  daysAhead: number = APP_CONFIG.defaultBookingDaysAhead
): BookableDateInfo[] {
  const todayIst = formatIstDate(now);
  const minutesOfDay = getIstMinutesOfDay(now);
  const closeAfterMidnight =
    APP_CONFIG.openMinuteOfDay + APP_CONFIG.totalOperatingMinutes - 1440; // 90 min

  const result: BookableDateInfo[] = [];

  if (minutesOfDay < closeAfterMidnight) {
    const yest = addCalendarDays(todayIst, -1);
    const [yy, ym, yd] = yest.split("-").map(Number);
    const ydt = new Date(Date.UTC(yy!, ym! - 1, yd!, 6));
    result.push({
      date: yest,
      dayShort: new Intl.DateTimeFormat("en-IN", { weekday: "short", timeZone: "Asia/Kolkata" }).format(ydt),
      dayNum: pad2(yd!),
      monthShort: new Intl.DateTimeFormat("en-IN", { month: "short", timeZone: "Asia/Kolkata" }).format(ydt),
      label: "Late Night",
      isWeekend: isWeekendBusinessDate(yest),
      isLateNightGrace: true,
    });
  }

  for (let i = 0; i <= daysAhead; i++) {
    const dateStr = addCalendarDays(todayIst, i);
    const [y, m, d] = dateStr.split("-").map(Number);
    const dt = new Date(Date.UTC(y!, m! - 1, d!, 6));
    const dayShort = new Intl.DateTimeFormat("en-IN", {
      weekday: "short",
      timeZone: "Asia/Kolkata",
    }).format(dt);
    const monthShort = new Intl.DateTimeFormat("en-IN", {
      month: "short",
      timeZone: "Asia/Kolkata",
    }).format(dt);

    result.push({
      date: dateStr,
      dayShort,
      dayNum: pad2(d!),
      monthShort,
      label: i === 0 ? "Today" : i === 1 ? "Tomorrow" : `${dayShort}, ${d} ${monthShort}`,
      isWeekend: isWeekendBusinessDate(dateStr),
      isLateNightGrace: false,
    });
  }

  return result;
}

export function isDateInBookingWindow(
  businessDate: string,
  now: Date = new Date(),
  daysAhead: number = APP_CONFIG.defaultBookingDaysAhead
): boolean {
  return getBookableDates(now, daysAhead).some((d) => d.date === businessDate);
}

/**
 * Validates that [startAt, endAt) falls cleanly inside the business day's operating hours,
 * aligns on 30-min steps, and satisfies min/max duration limits.
 */
export function validateSlotBounds(
  businessDate: string,
  startAt: Date,
  endAt: Date,
  now: Date = new Date(),
  options?: { allowPast?: boolean }
): { ok: true; startOffset: number; endOffset: number; durationMinutes: number } | { ok: false; error: string } {
  const startOffset = dateToBusinessOffset(businessDate, startAt);
  const endOffset = dateToBusinessOffset(businessDate, endAt);
  const durationMinutes = endOffset - startOffset;

  if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) {
    return { ok: false, error: "Invalid slot timestamps." };
  }
  if (startOffset < 0 || endOffset > APP_CONFIG.totalOperatingMinutes) {
    return {
      ok: false,
      error: "Selected time is outside operating hours (05:30 AM – 01:30 AM IST).",
    };
  }
  if (
    startOffset % APP_CONFIG.slotStepMinutes !== 0 ||
    endOffset % APP_CONFIG.slotStepMinutes !== 0
  ) {
    return {
      ok: false,
      error: "Slots must start and end on 30-minute boundaries.",
    };
  }
  if (durationMinutes < APP_CONFIG.minBookingMinutes) {
    return {
      ok: false,
      error: `Minimum booking duration is ${APP_CONFIG.minBookingMinutes} minutes.`,
    };
  }
  if (durationMinutes > APP_CONFIG.maxBookingMinutes) {
    return {
      ok: false,
      error: `Maximum booking duration per reservation is ${APP_CONFIG.maxBookingMinutes / 60} hours.`,
    };
  }
  if (!options?.allowPast && startAt.getTime() <= now.getTime()) {
    return { ok: false, error: "Cannot book a slot that has already started." };
  }
  if (endAt.getTime() - startAt.getTime() > DAY_MS) {
    return { ok: false, error: "Invalid duration." };
  }

  return { ok: true, startOffset, endOffset, durationMinutes };
}
