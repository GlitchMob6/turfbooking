import { describe, it, expect } from "vitest";
import {
  buildBusinessDaySlots,
  businessOffsetToDate,
  formatIstDate,
  getBookableDates,
  isWeekendBusinessDate,
  timestampToBusinessDate,
  validateSlotBounds,
} from "@/lib/time";

describe("IST cross-midnight time engine", () => {
  it("generates exactly 40 half-hour slots from 05:30 AM to 01:30 AM next morning", () => {
    const slots = buildBusinessDaySlots("2026-12-25");
    expect(slots).toHaveLength(40);
    expect(slots[0]?.startLabel).toBe("05:30 AM");
    expect(slots[0]?.endLabel).toBe("06:00 AM");
    expect(slots[0]?.isNextDay).toBe(false);

    const last = slots[slots.length - 1]!;
    expect(last.startLabel).toBe("01:00 AM");
    expect(last.endLabel).toBe("01:30 AM");
    expect(last.isNextDay).toBe(true);
  });

  it("maps 00:45 AM IST back to previous business date", () => {
    const lateNightUtc = new Date("2026-12-25T19:15:00.000Z"); // 2026-12-26 00:45 IST
    expect(formatIstDate(lateNightUtc)).toBe("2026-12-26");
    expect(timestampToBusinessDate(lateNightUtc)).toBe("2026-12-25");
  });

  it("returns 5 rolling dates during daytime and includes Late Night grace between 00:00-01:30 IST", () => {
    const daytime = new Date("2026-12-25T06:00:00.000Z"); // 11:30 IST
    const dayDates = getBookableDates(daytime, 4);
    expect(dayDates).toHaveLength(5);
    expect(dayDates[0]?.date).toBe("2026-12-25");
    expect(dayDates[4]?.date).toBe("2026-12-29");
    expect(dayDates.some((d) => d.isLateNightGrace)).toBe(false);

    const graceTime = new Date("2026-12-25T19:00:00.000Z"); // 2026-12-26 00:30 IST
    const graceDates = getBookableDates(graceTime, 4);
    expect(graceDates[0]?.isLateNightGrace).toBe(true);
    expect(graceDates[0]?.date).toBe("2026-12-25");
    expect(graceDates[1]?.date).toBe("2026-12-26");
  });

  it("enforces 1-hour minimum and 30-minute boundary alignment", () => {
    const now = businessOffsetToDate("2026-12-25", 0);
    // 30-min booking rejected
    const tooShort = validateSlotBounds(
      "2026-12-25",
      businessOffsetToDate("2026-12-25", 60),
      businessOffsetToDate("2026-12-25", 90),
      now
    );
    expect(tooShort.ok).toBe(false);

    // 2.5-hr cross-midnight booking accepted
    const valid = validateSlotBounds(
      "2026-12-25",
      businessOffsetToDate("2026-12-25", 1050), // 23:00
      businessOffsetToDate("2026-12-25", 1200), // 01:30 next day
      now
    );
    expect(valid.ok).toBe(true);
    if (valid.ok) expect(valid.durationMinutes).toBe(150);

    // Misaligned minute rejected
    const badStep = validateSlotBounds(
      "2026-12-25",
      businessOffsetToDate("2026-12-25", 75),
      businessOffsetToDate("2026-12-25", 135),
      now
    );
    expect(badStep.ok).toBe(false);
  });

  it("detects weekends accurately in IST", () => {
    expect(isWeekendBusinessDate("2026-12-25")).toBe(false); // Friday
    expect(isWeekendBusinessDate("2026-12-26")).toBe(true); // Saturday
    expect(isWeekendBusinessDate("2026-12-27")).toBe(true); // Sunday
  });
});
