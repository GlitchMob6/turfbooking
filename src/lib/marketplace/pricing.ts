import { and, eq } from "drizzle-orm";
import type { AppDb } from "@/db";
import {
  packages,
  platformPolicies,
  venuePricingRules,
  venues,
  type CancelPolicyTier,
  type ReservationFeeConfig,
  type ReservationFeeMode,
} from "@/db/schema";
import { AppError } from "@/lib/http";
import { isWeekendDate } from "./timezone";

export const PLATFORM_STANDARD_CANCEL_TIERS: CancelPolicyTier[] = [
  { minHoursBefore: 24, refundPercent: 100 },
  { minHoursBefore: 4, refundPercent: 50 },
  { minHoursBefore: 0, refundPercent: 0 },
];

export interface MarketplacePriceLineItem {
  label: string;
  offsetStartMinutes: number;
  offsetEndMinutes: number;
  ratePerHourPaise: number;
  amountPaise: number;
  isPeak: boolean;
}

export interface MarketplaceQuote {
  venueId: string;
  packageId: string;
  dayType: "WEEKDAY" | "WEEKEND";
  durationMinutes: number;
  subtotalPaise: number;
  discountPaise: number;
  totalPaise: number;
  reservationFeeMode: ReservationFeeMode;
  suggestedReservationFeePaise: number;
  remainingPayableIfFeePaidPaise: number;
  breakdown: MarketplacePriceLineItem[];
}

/**
 * Resolves the highest matching refund percent for a cancellation.
 * Platform invariant: a venue may offer MORE generous terms, NEVER weaker than
 * the platform standard (>24h: 100%, 4-24h: 50%, <4h: 0%).
 */
export function computeCustomerCancelRefundPercent(params: {
  hoursBeforeStart: number;
  venueTiers?: CancelPolicyTier[] | null;
  platformTiers?: CancelPolicyTier[] | null;
}): number {
  const pickPercent = (tiers: CancelPolicyTier[]): number => {
    const sorted = [...tiers].sort((a, b) => b.minHoursBefore - a.minHoursBefore);
    for (const tier of sorted) {
      if (params.hoursBeforeStart >= tier.minHoursBefore) {
        return Math.max(0, Math.min(100, Math.round(tier.refundPercent)));
      }
    }
    return 0;
  };

  const platformPct = pickPercent(
    params.platformTiers && params.platformTiers.length > 0
      ? params.platformTiers
      : PLATFORM_STANDARD_CANCEL_TIERS
  );

  if (!params.venueTiers || params.venueTiers.length === 0) {
    return platformPct;
  }

  const venuePct = pickPercent(params.venueTiers);
  // Customer protection floor: take the MORE generous refund percentage
  return Math.max(platformPct, venuePct);
}

/**
 * Exact integer-paise refund computation.
 */
export function computeRefundAmountPaise(
  reservationFeePaidPaise: number,
  refundPercent: number
): number {
  if (reservationFeePaidPaise <= 0 || refundPercent <= 0) return 0;
  if (refundPercent >= 100) return reservationFeePaidPaise;
  return Math.round((reservationFeePaidPaise * refundPercent) / 100);
}

/**
 * Exact integer-paise commission computation strictly on ACTUAL amount collected.
 */
export function computeCommissionPaise(
  actualCollectedPaise: number,
  commissionRateBps: number
): number {
  if (actualCollectedPaise <= 0 || commissionRateBps <= 0) return 0;
  return Math.round((actualCollectedPaise * commissionRateBps) / 10000);
}

/**
 * Computes reservation fee in integer paise, clamped inside Super Admin's platform limits
 * and never exceeding the booking total.
 */
export function computeReservationFeePaise(params: {
  totalPaise: number;
  startOffsetMinutes: number;
  mode: ReservationFeeMode;
  config: ReservationFeeConfig;
  platformMinPaise: number;
  platformMaxPaise: number;
}): number {
  if (params.mode === "NONE" || params.totalPaise <= 0) return 0;

  let raw = 0;
  const slotOverride = params.config.slotOverrides?.find(
    (o) =>
      params.startOffsetMinutes >= o.startMinute &&
      params.startOffsetMinutes < o.endMinute
  );

  if (slotOverride) {
    raw = slotOverride.flatPaise;
  } else if (params.config.type === "PERCENT") {
    const bps = Math.max(0, Math.min(10000, params.config.percentBps ?? 0));
    raw = Math.round((params.totalPaise * bps) / 10000);
  } else {
    raw = Math.max(0, params.config.flatPaise ?? 0);
  }

  const clampedToPlatform = Math.max(
    params.platformMinPaise,
    Math.min(params.platformMaxPaise, raw)
  );
  return Math.min(params.totalPaise, Math.round(clampedToPlatform));
}

async function getNumericPolicy(
  db: AppDb,
  key: string,
  fallback: number
): Promise<number> {
  const [row] = await db
    .select({ value: platformPolicies.value })
    .from(platformPolicies)
    .where(eq(platformPolicies.key, key));
  if (!row) return fallback;
  const num = Number(row.value);
  return Number.isFinite(num) ? num : fallback;
}

/**
 * Server-authoritative marketplace booking quote.
 * Matches rules in order: package-specific -> venue-wide default.
 * Always computes in integer paise; never trusts client-submitted prices.
 */
export async function computeMarketplaceQuote(
  db: AppDb,
  params: {
    venueId: string;
    packageId: string;
    businessDate: string;
    startOffsetMinutes: number;
    endOffsetMinutes: number;
    slotStepMinutes: number;
    resourceCount: number;
  }
): Promise<MarketplaceQuote> {
  const [venue] = await db
    .select()
    .from(venues)
    .where(eq(venues.id, params.venueId));
  if (!venue) {
    throw new AppError("Venue not found.", 404, "NOT_FOUND");
  }

  const [pkg] = await db
    .select()
    .from(packages)
    .where(
      and(eq(packages.id, params.packageId), eq(packages.venueId, params.venueId))
    );
  if (!pkg || !pkg.isActive) {
    throw new AppError("Package not found.", 404, "NOT_FOUND");
  }

  const rules = await db
    .select()
    .from(venuePricingRules)
    .where(
      and(
        eq(venuePricingRules.venueId, params.venueId),
        eq(venuePricingRules.isActive, true)
      )
    );

  const dayType: "WEEKDAY" | "WEEKEND" = isWeekendDate(params.businessDate)
    ? "WEEKEND"
    : "WEEKDAY";

  const breakdown: MarketplacePriceLineItem[] = [];
  let baseSumPaise = 0;

  for (
    let offset = params.startOffsetMinutes;
    offset < params.endOffsetMinutes;
    offset += params.slotStepMinutes
  ) {
    const pkgRule = rules.find(
      (r) =>
        r.packageId === pkg.id &&
        r.dayType === dayType &&
        offset >= r.startMinute &&
        offset < r.endMinute
    );
    const defaultRule = rules.find(
      (r) =>
        !r.packageId &&
        !r.resourceId &&
        r.dayType === dayType &&
        offset >= r.startMinute &&
        offset < r.endMinute
    );
    const matched = pkgRule ?? defaultRule;
    if (!matched) {
      throw new AppError(
        `No pricing rule covers this time slot (${dayType}, offset ${offset} min). Extend the venue's pricing rules to cover all operating hours.`,
        400,
        "VALIDATION_ERROR"
      );
    }

    const segmentPaise = Math.round(
      (matched.ratePerHourPaise * params.slotStepMinutes) / 60
    );
    const amountPaise = pkgRule
      ? segmentPaise
      : segmentPaise * Math.max(1, params.resourceCount);

    baseSumPaise += amountPaise;
    breakdown.push({
      label: matched.label,
      offsetStartMinutes: offset,
      offsetEndMinutes: offset + params.slotStepMinutes,
      ratePerHourPaise: matched.ratePerHourPaise,
      amountPaise,
      isPeak: matched.isPeak,
    });
  }

  const multiplier = Number(pkg.bundleMultiplier ?? 1);
  const rawTotal =
    Number.isFinite(multiplier) && multiplier > 0 && multiplier !== 1 && params.resourceCount > 1
      ? Math.round(baseSumPaise * multiplier)
      : baseSumPaise;
  // Round to nearest whole rupee (100 paise) only when bundle discount applied
  const totalPaise =
    rawTotal !== baseSumPaise ? Math.round(rawTotal / 100) * 100 : rawTotal;
  const discountPaise = Math.max(0, baseSumPaise - totalPaise);

  const [minFee, maxFee] = await Promise.all([
    getNumericPolicy(db, "reservation_fee_min_paise", 0),
    getNumericPolicy(db, "reservation_fee_max_paise", 500_000),
  ]);

  const suggestedReservationFeePaise = computeReservationFeePaise({
    totalPaise,
    startOffsetMinutes: params.startOffsetMinutes,
    mode: venue.reservationFeeMode,
    config: venue.reservationFeeConfig ?? { type: "FLAT", flatPaise: 0 },
    platformMinPaise: minFee,
    platformMaxPaise: maxFee,
  });

  return {
    venueId: venue.id,
    packageId: pkg.id,
    dayType,
    durationMinutes: params.endOffsetMinutes - params.startOffsetMinutes,
    subtotalPaise: baseSumPaise,
    discountPaise,
    totalPaise,
    reservationFeeMode: venue.reservationFeeMode,
    suggestedReservationFeePaise,
    remainingPayableIfFeePaidPaise: Math.max(
      0,
      totalPaise - suggestedReservationFeePaise
    ),
    breakdown,
  };
}
