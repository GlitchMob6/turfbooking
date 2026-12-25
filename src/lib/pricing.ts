import { APP_CONFIG } from "./config";
import { formatMinuteLabel, isWeekendBusinessDate } from "./time";

export interface PricingRuleInput {
  dayType: "WEEKDAY" | "WEEKEND";
  startMinute: number; // offset from 05:30 AM (0..1200)
  endMinute: number;
  ratePerHourPaise: number;
  label: string;
  isPeak: boolean;
  isActive: boolean;
}

export interface PriceLineItem {
  label: string;
  slotStart: string;
  slotEnd: string;
  ratePerHourPaise: number;
  amountPaise: number;
  isPeak: boolean;
}

export interface PriceQuote {
  dayType: "WEEKDAY" | "WEEKEND";
  scope: "GROUND" | "FULL_TURF";
  durationMinutes: number;
  singleGroundSubtotalPaise: number;
  subtotalPaise: number;
  discountPaise: number;
  totalPaise: number;
  fullTurfMultiplier: number;
  breakdown: PriceLineItem[];
}

export function findRuleForOffset(
  rules: PricingRuleInput[],
  dayType: "WEEKDAY" | "WEEKEND",
  offsetMinutes: number
): PricingRuleInput | null {
  return (
    rules.find(
      (r) =>
        r.isActive &&
        r.dayType === dayType &&
        offsetMinutes >= r.startMinute &&
        offsetMinutes < r.endMinute
    ) || null
  );
}

/**
 * Computes exact booking price server-side by summing every 30-minute segment.
 * Late-night slots (00:00–01:30) inherit the parent businessDate's weekday/weekend type.
 */
export function computeBookingQuote(params: {
  businessDate: string;
  startOffset: number;
  endOffset: number;
  scope: "GROUND" | "FULL_TURF";
  fullTurfMultiplier: number;
  rules: PricingRuleInput[];
}): PriceQuote {
  const dayType = isWeekendBusinessDate(params.businessDate) ? "WEEKEND" : "WEEKDAY";
  const breakdown: PriceLineItem[] = [];
  let singleGroundSubtotalPaise = 0;

  for (
    let offset = params.startOffset;
    offset < params.endOffset;
    offset += APP_CONFIG.slotStepMinutes
  ) {
    const rule = findRuleForOffset(params.rules, dayType, offset);
    if (!rule) {
      throw new Error(
        `No active pricing rule configured for ${dayType} offset ${offset} min.`
      );
    }
    const segmentPaise = Math.round(
      (rule.ratePerHourPaise * APP_CONFIG.slotStepMinutes) / 60
    );
    singleGroundSubtotalPaise += segmentPaise;

    breakdown.push({
      label: rule.label,
      slotStart: formatMinuteLabel(APP_CONFIG.openMinuteOfDay + offset),
      slotEnd: formatMinuteLabel(
        APP_CONFIG.openMinuteOfDay + offset + APP_CONFIG.slotStepMinutes
      ),
      ratePerHourPaise: rule.ratePerHourPaise,
      amountPaise: segmentPaise,
      isPeak: rule.isPeak,
    });
  }

  let subtotalPaise = singleGroundSubtotalPaise;
  let discountPaise = 0;
  let totalPaise = singleGroundSubtotalPaise;

  if (params.scope === "FULL_TURF") {
    const rawTwoGround = singleGroundSubtotalPaise * 2;
    const discounted = Math.round(singleGroundSubtotalPaise * params.fullTurfMultiplier);
    // Round to nearest whole rupee (100 paise) for clean receipts
    totalPaise = Math.round(discounted / 100) * 100;
    subtotalPaise = rawTwoGround;
    discountPaise = Math.max(0, rawTwoGround - totalPaise);
  }

  return {
    dayType,
    scope: params.scope,
    durationMinutes: params.endOffset - params.startOffset,
    singleGroundSubtotalPaise,
    subtotalPaise,
    discountPaise,
    totalPaise,
    fullTurfMultiplier: params.fullTurfMultiplier,
    breakdown,
  };
}
