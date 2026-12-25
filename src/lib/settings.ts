import type { AppDb } from "@/db";
import { systemSettings } from "@/db/schema";
import { APP_CONFIG } from "./config";
import { cacheDel, cacheGet, cacheSet } from "./cache";

const SETTINGS_CACHE_KEY = "settings:v1";

export interface SystemSettingsMap {
  brand_name: string;
  support_phone: string;
  booking_days_ahead: number;
  hold_duration_minutes: number;
  max_unpaid_bookings_per_user: number;
  cancel_cutoff_hours: number;
  refund_fee_percent: number;
  pay_at_turf_enabled: boolean;
}

export const DEFAULT_SETTINGS: SystemSettingsMap = {
  brand_name: APP_CONFIG.brandName,
  support_phone: APP_CONFIG.supportPhone,
  booking_days_ahead: APP_CONFIG.defaultBookingDaysAhead,
  hold_duration_minutes: APP_CONFIG.defaultHoldDurationMinutes,
  max_unpaid_bookings_per_user: APP_CONFIG.defaultMaxUnpaidBookingsPerUser,
  cancel_cutoff_hours: APP_CONFIG.defaultCancelCutoffHours,
  refund_fee_percent: APP_CONFIG.defaultRefundFeePercent,
  pay_at_turf_enabled: true,
};

export async function invalidateSettingsCache(): Promise<void> {
  await cacheDel(SETTINGS_CACHE_KEY);
}

export async function getSystemSettings(
  db: AppDb,
  options?: { bypassCache?: boolean }
): Promise<SystemSettingsMap> {
  if (!options?.bypassCache) {
    const cached = await cacheGet<SystemSettingsMap>(SETTINGS_CACHE_KEY);
    if (cached) return cached;
  }

  const rows = await db.select().from(systemSettings);
  const map: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    map[row.key] = row.value;
  }
  const result: SystemSettingsMap = {
    brand_name: String(map.brand_name ?? DEFAULT_SETTINGS.brand_name),
    support_phone: String(map.support_phone ?? DEFAULT_SETTINGS.support_phone),
    booking_days_ahead: Number(map.booking_days_ahead ?? DEFAULT_SETTINGS.booking_days_ahead),
    hold_duration_minutes: Number(
      map.hold_duration_minutes ?? DEFAULT_SETTINGS.hold_duration_minutes
    ),
    max_unpaid_bookings_per_user: Number(
      map.max_unpaid_bookings_per_user ?? DEFAULT_SETTINGS.max_unpaid_bookings_per_user
    ),
    cancel_cutoff_hours: Number(
      map.cancel_cutoff_hours ?? DEFAULT_SETTINGS.cancel_cutoff_hours
    ),
    refund_fee_percent: Number(
      map.refund_fee_percent ?? DEFAULT_SETTINGS.refund_fee_percent
    ),
    pay_at_turf_enabled: Boolean(map.pay_at_turf_enabled ?? true),
  };

  await cacheSet(SETTINGS_CACHE_KEY, result, 15);
  return result;
}
