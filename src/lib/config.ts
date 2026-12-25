export const APP_CONFIG = {
  brandName: process.env.NEXT_PUBLIC_BRAND_NAME || "GreenPitch Arena",
  supportPhone: process.env.NEXT_PUBLIC_SUPPORT_PHONE || "+919876543210",
  timezone: "Asia/Kolkata",
  istOffsetMinutes: 330, // UTC+05:30

  // Operating window per business day: 05:30 AM -> 01:30 AM next morning (20 hours = 1200 minutes)
  openMinuteOfDay: 5 * 60 + 30, // 330
  totalOperatingMinutes: 20 * 60, // 1200 (40 half-hour slots)
  slotStepMinutes: 30,
  minBookingMinutes: 60,
  maxBookingMinutes: 6 * 60, // Safety cap: 6 hours per single booking

  // Default policy values (overridable in Super Admin system_settings)
  defaultBookingDaysAhead: 4, // Today + 4 days = 5 bookable dates total
  defaultHoldDurationMinutes: 10,
  defaultMaxUnpaidBookingsPerUser: 2,
  defaultCancelCutoffHours: 4,
  defaultRefundFeePercent: 0,

  // Session TTLs
  userSessionDays: 30,
  adminSessionHours: 12,
  otpTtlMinutes: 5,
  otpResendCooldownSeconds: 60,
  otpMaxAttempts: 5,

  // Cookie names
  userCookieName: "gp_user_session",
  adminCookieName: "gp_admin_session",
} as const;
