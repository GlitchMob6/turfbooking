import { z } from "zod";

/**
 * Normalizes Indian 10-digit numbers or +91 E.164 inputs to "+91XXXXXXXXXX".
 */
export function normalizeIndianPhone(raw: string): string | null {
  const digits = raw.replace(/[^\d+]/g, "");
  if (/^\+91[6-9]\d{9}$/.test(digits)) return digits;
  if (/^91[6-9]\d{9}$/.test(digits)) return `+${digits}`;
  if (/^[6-9]\d{9}$/.test(digits)) return `+91${digits}`;
  if (/^0[6-9]\d{9}$/.test(digits)) return `+91${digits.slice(1)}`;
  return null;
}

export const phoneSchema = z
  .string()
  .trim()
  .transform((val, ctx) => {
    const norm = normalizeIndianPhone(val);
    if (!norm) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Enter a valid 10-digit Indian mobile number.",
      });
      return z.NEVER;
    }
    return norm;
  });

export const usernameSchema = z
  .string()
  .trim()
  .min(2, "Name must be at least 2 characters.")
  .max(40, "Name must be 40 characters or fewer.")
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9 ._-]*$/, "Use letters, numbers, spaces, dots, or hyphens only.");

export const businessDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD.");

export const otpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "OTP must be a 6-digit number.");

export const otpRequestSchema = z.object({
  phone: phoneSchema,
});

export const otpVerifySchema = z.object({
  phone: phoneSchema,
  code: otpCodeSchema,
});

export const profileUpdateSchema = z.object({
  username: usernameSchema,
});

export const quoteRequestSchema = z.object({
  turfId: z.string().uuid(),
  scope: z.enum(["GROUND", "FULL_TURF"]),
  groundId: z.string().uuid().optional().nullable(),
  businessDate: businessDateSchema,
  startAt: z.string().datetime(),
  endAt: z.string().datetime(),
});

export const createBookingSchema = z.object({
  turfId: z.string().uuid(),
  scope: z.enum(["GROUND", "FULL_TURF"]),
  groundId: z.string().uuid().optional().nullable(),
  businessDate: businessDateSchema,
  startAt: z.string().datetime(),
  endAt: z.string().datetime(),
  paymentMethod: z.enum(["RAZORPAY", "PAY_AT_TURF"]),
  idempotencyKey: z.string().min(8).max(128).optional(),
  notes: z.string().trim().max(240).optional(),
});

export const offlineBookingSchema = z.object({
  source: z.enum(["OFFLINE", "BLOCK"]),
  turfId: z.string().uuid(),
  scope: z.enum(["GROUND", "FULL_TURF"]),
  groundId: z.string().uuid().optional().nullable(),
  businessDate: businessDateSchema,
  startAt: z.string().datetime(),
  endAt: z.string().datetime(),
  customerName: z.string().trim().min(2).max(80),
  customerPhone: z.string().trim().max(20).optional().default(""),
  paymentMethod: z.enum(["CASH", "UPI", "CARD", "NONE"]).default("CASH"),
  paymentStatus: z.enum(["PAID", "UNPAID"]).default("PAID"),
  customTotalPaise: z.number().int().min(0).max(10_000_000).optional(),
  notes: z.string().trim().max(400).optional(),
});

export const adminStatusUpdateSchema = z.object({
  action: z.enum(["MARK_PAID", "CHECK_IN", "COMPLETE", "NO_SHOW", "CANCEL"]),
  paymentMethod: z.enum(["CASH", "UPI", "CARD"]).optional(),
  reason: z.string().trim().max(300).optional(),
});

export const adminRefundSchema = z.object({
  amountPaise: z.number().int().positive().optional(),
  reason: z.string().trim().min(3).max(300),
});

export const adminLoginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  password: z.string().min(6, "Password is required.").max(128),
  totpCode: z.string().trim().optional(),
});

export const pricingUpdateSchema = z.object({
  turfId: z.string().uuid(),
  fullTurfMultiplier: z.number().min(1.0).max(2.5),
  rules: z
    .array(
      z.object({
        dayType: z.enum(["WEEKDAY", "WEEKEND"]),
        startMinute: z.number().int().min(0).max(1170),
        endMinute: z.number().int().min(30).max(1200),
        ratePerHourPaise: z.number().int().min(10000).max(5_000_000),
        label: z.string().trim().min(2).max(60),
        isPeak: z.boolean(),
        isActive: z.boolean().default(true),
      })
    )
    .min(2),
});

export const settingsUpdateSchema = z.object({
  brand_name: z.string().trim().min(2).max(60).optional(),
  support_phone: z.string().trim().min(8).max(20).optional(),
  booking_days_ahead: z.number().int().min(1).max(30).optional(),
  hold_duration_minutes: z.number().int().min(3).max(30).optional(),
  max_unpaid_bookings_per_user: z.number().int().min(1).max(10).optional(),
  cancel_cutoff_hours: z.number().int().min(0).max(72).optional(),
  refund_fee_percent: z.number().min(0).max(50).optional(),
  pay_at_turf_enabled: z.boolean().optional(),
});

export const staffCreateSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  name: z.string().trim().min(2).max(60),
  phoneE164: z.string().trim().max(20).optional(),
  role: z.enum(["SUPER_ADMIN", "MANAGER", "STAFF"]),
  venueId: z.string().uuid().optional().nullable(),
  permissions: z.array(z.string().min(2).max(40)).optional(),
  password: z
    .string()
    .min(10, "Password must be at least 10 characters.")
    .max(128)
    .regex(/[A-Z]/, "Include at least one uppercase letter.")
    .regex(/[a-z]/, "Include at least one lowercase letter.")
    .regex(/[0-9]/, "Include at least one number."),
});

export const staffPatchSchema = z.object({
  isActive: z.boolean().optional(),
  role: z.enum(["SUPER_ADMIN", "MANAGER", "STAFF"]).optional(),
  newPassword: z.string().min(10).max(128).optional(),
});
