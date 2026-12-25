import { z } from "zod";

const isProd = process.env.NODE_ENV === "production";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().optional().default(""),
  DATABASE_DIRECT_URL: z.string().optional().default(""),
  PGLITE_DATA_DIR: z.string().optional().default("./.data/pglite"),
  NEXT_PUBLIC_APP_URL: z.string().optional().default("http://localhost:3000"),
  AUTH_SECRET: z.string().optional().default(""),
  OTP_PEPPER: z.string().optional().default(""),
  CRON_SECRET: z.string().optional().default(""),
  UPSTASH_REDIS_REST_URL: z.string().optional().default(""),
  UPSTASH_REDIS_REST_TOKEN: z.string().optional().default(""),
  RAZORPAY_KEY_ID: z.string().optional().default(""),
  RAZORPAY_KEY_SECRET: z.string().optional().default(""),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional().default(""),
  RAZORPAY_MOCK_MODE: z.string().optional().default(""),
  SMS_PROVIDER: z.enum(["mock", "msg91", "twilio"]).optional().default("mock"),
  MSG91_AUTH_KEY: z.string().optional().default(""),
  MSG91_TEMPLATE_ID: z.string().optional().default(""),
  TWILIO_ACCOUNT_SID: z.string().optional().default(""),
  TWILIO_AUTH_TOKEN: z.string().optional().default(""),
  TWILIO_FROM_NUMBER: z.string().optional().default(""),
});

const parsed = envSchema.parse(process.env);

const DEV_AUTH_SECRET = "dev-only-greenpitch-auth-secret-do-not-use-in-prod-2026";
const DEV_OTP_PEPPER = "dev-only-greenpitch-otp-pepper-do-not-use-in-prod-2026";
const DEV_CRON_SECRET = "dev-only-greenpitch-cron-secret-do-not-use-in-prod-2026";

export function getAuthSecret(): string {
  if (parsed.AUTH_SECRET && parsed.AUTH_SECRET.length >= 24) return parsed.AUTH_SECRET;
  if (isProd && process.env.DATABASE_URL) {
    throw new Error("AUTH_SECRET must be set (>= 24 chars) in production.");
  }
  return DEV_AUTH_SECRET;
}

export function getOtpPepper(): string {
  if (parsed.OTP_PEPPER && parsed.OTP_PEPPER.length >= 24) return parsed.OTP_PEPPER;
  if (isProd && process.env.DATABASE_URL) {
    throw new Error("OTP_PEPPER must be set (>= 24 chars) in production.");
  }
  return DEV_OTP_PEPPER;
}

export function getCronSecret(): string {
  if (parsed.CRON_SECRET && parsed.CRON_SECRET.length >= 16) return parsed.CRON_SECRET;
  if (isProd && process.env.DATABASE_URL) {
    throw new Error("CRON_SECRET must be set (>= 16 chars) in production.");
  }
  return DEV_CRON_SECRET;
}

export const env = {
  ...parsed,
  isProd,
  hasExternalPostgres: Boolean(parsed.DATABASE_URL?.trim()),
  hasRedis: Boolean(
    parsed.UPSTASH_REDIS_REST_URL?.trim() && parsed.UPSTASH_REDIS_REST_TOKEN?.trim()
  ),
  isRazorpayMock:
    parsed.RAZORPAY_MOCK_MODE === "true" ||
    !parsed.RAZORPAY_KEY_ID?.trim() ||
    !parsed.RAZORPAY_KEY_SECRET?.trim(),
};
