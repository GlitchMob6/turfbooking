import { describe, it, expect } from "vitest";
import { computeBookingQuote, type PricingRuleInput } from "@/lib/pricing";

const sampleRules: PricingRuleInput[] = [
  {
    dayType: "WEEKDAY",
    startMinute: 0,
    endMinute: 750, // 05:30–18:00
    ratePerHourPaise: 80000, // ₹800/hr
    label: "Daylight (Weekday)",
    isPeak: false,
    isActive: true,
  },
  {
    dayType: "WEEKDAY",
    startMinute: 750,
    endMinute: 1200, // 18:00–01:30
    ratePerHourPaise: 110000, // ₹1100/hr
    label: "Peak (Weekday)",
    isPeak: true,
    isActive: true,
  },
  {
    dayType: "WEEKEND",
    startMinute: 0,
    endMinute: 750,
    ratePerHourPaise: 100000, // ₹1000/hr
    label: "Daylight (Weekend)",
    isPeak: false,
    isActive: true,
  },
  {
    dayType: "WEEKEND",
    startMinute: 750,
    endMinute: 1200,
    ratePerHourPaise: 130000, // ₹1300/hr
    label: "Peak (Weekend)",
    isPeak: true,
    isActive: true,
  },
];

describe("Pricing engine", () => {
  it("computes mixed daylight-to-peak weekday booking accurately", () => {
    // Friday 17:30 (720) to 19:00 (810) => 30m @ ₹800 + 60m @ ₹1100 = ₹400 + ₹1100 = ₹1500
    const quote = computeBookingQuote({
      businessDate: "2026-12-25",
      startOffset: 720,
      endOffset: 810,
      scope: "GROUND",
      fullTurfMultiplier: 1.9,
      rules: sampleRules,
    });
    expect(quote.dayType).toBe("WEEKDAY");
    expect(quote.totalPaise).toBe(150000);
    expect(quote.discountPaise).toBe(0);
    expect(quote.breakdown).toHaveLength(3);
  });

  it("applies full-turf bundle multiplier and discount accurately", () => {
    // Saturday 20:00 (870) to 21:00 (930) => single = ₹1300, raw 2x = ₹2600, 1.9x = ₹2470
    const quote = computeBookingQuote({
      businessDate: "2026-12-26",
      startOffset: 870,
      endOffset: 930,
      scope: "FULL_TURF",
      fullTurfMultiplier: 1.9,
      rules: sampleRules,
    });
    expect(quote.dayType).toBe("WEEKEND");
    expect(quote.subtotalPaise).toBe(260000);
    expect(quote.totalPaise).toBe(247000);
    expect(quote.discountPaise).toBe(13000);
  });

  it("keeps Friday late-night 00:00-01:30 slot on Friday weekday peak rate", () => {
    const quote = computeBookingQuote({
      businessDate: "2026-12-25",
      startOffset: 1110, // 00:00 Sat morning belonging to Fri business day
      endOffset: 1170, // 01:00
      scope: "GROUND",
      fullTurfMultiplier: 1.9,
      rules: sampleRules,
    });
    expect(quote.dayType).toBe("WEEKDAY");
    expect(quote.totalPaise).toBe(110000);
  });
});
