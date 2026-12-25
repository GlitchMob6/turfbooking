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

function readLiveEnv() {
  return envSchema.parse(process.env);
}

const DEV_AUTH_SECRET = "dev-only-greenpitch-auth-secret-do-not-use-in-prod-2026";
const DEV_OTP_PEPPER = "dev-only-greenpitch-otp-pepper-do-not-use-in-prod-2026";
const DEV_CRON_SECRET = "dev-only-greenpitch-cron-secret-do-not-use-in-prod-2026";

export function getAuthSecret(): string {
  const s = process.env.AUTH_SECRET;
  if (s && s.length >= 24) return s;
  if (isProd && (process.env.DATABASE_URL || process.env.CLOUDFLARE_BUILD === "1")) {
    throw new Error("AUTH_SECRET must be set (>= 24 chars) in production.");
  }
  return DEV_AUTH_SECRET;
}

export function getOtpPepper(): string {
  const s = process.env.OTP_PEPPER;
  if (s && s.length >= 24) return s;
  if (isProd && (process.env.DATABASE_URL || process.env.CLOUDFLARE_BUILD === "1")) {
    throw new Error("OTP_PEPPER must be set (>= 24 chars) in production.");
  }
  return DEV_OTP_PEPPER;
}

export function getCronSecret(): string {
  const s = process.env.CRON_SECRET;
  if (s && s.length >= 16) return s;
  if (isProd && (process.env.DATABASE_URL || process.env.CLOUDFLARE_BUILD === "1")) {
    throw new Error("CRON_SECRET must be set (>= 16 chars) in production.");
  }
  return DEV_CRON_SECRET;
}

/**
 * Dynamic getters so Cloudflare Workers runtime secrets populated after module load
 * are always read accurately (while preserving Zod defaults locally).
 */
export const env = {
  get NODE_ENV() {
    return readLiveEnv().NODE_ENV;
  },
  get DATABASE_URL() {
    return readLiveEnv().DATABASE_URL;
  },
  get DATABASE_DIRECT_URL() {
    return readLiveEnv().DATABASE_DIRECT_URL;
  },
  get PGLITE_DATA_DIR() {
    return readLiveEnv().PGLITE_DATA_DIR;
  },
  get NEXT_PUBLIC_APP_URL() {
    return readLiveEnv().NEXT_PUBLIC_APP_URL;
  },
  get UPSTASH_REDIS_REST_URL() {
    return readLiveEnv().UPSTASH_REDIS_REST_URL;
  },
  get UPSTASH_REDIS_REST_TOKEN() {
    return readLiveEnv().UPSTASH_REDIS_REST_TOKEN;
  },
  get RAZORPAY_KEY_ID() {
    return readLiveEnv().RAZORPAY_KEY_ID;
  },
  get RAZORPAY_KEY_SECRET() {
    return readLiveEnv().RAZORPAY_KEY_SECRET;
  },
  get RAZORPAY_WEBHOOK_SECRET() {
    return readLiveEnv().RAZORPAY_WEBHOOK_SECRET;
  },
  get RAZORPAY_MOCK_MODE() {
    return readLiveEnv().RAZORPAY_MOCK_MODE;
  },
  get SMS_PROVIDER() {
    return readLiveEnv().SMS_PROVIDER;
  },
  get MSG91_AUTH_KEY() {
    return readLiveEnv().MSG91_AUTH_KEY;
  },
  get MSG91_TEMPLATE_ID() {
    return readLiveEnv().MSG91_TEMPLATE_ID;
  },
  get TWILIO_ACCOUNT_SID() {
    return readLiveEnv().TWILIO_ACCOUNT_SID;
  },
  get TWILIO_AUTH_TOKEN() {
    return readLiveEnv().TWILIO_AUTH_TOKEN;
  },
  get TWILIO_FROM_NUMBER() {
    return readLiveEnv().TWILIO_FROM_NUMBER;
  },
  isProd,
  get hasExternalPostgres() {
    return Boolean(process.env.DATABASE_URL?.trim());
  },
  get hasRedis() {
    return Boolean(
      process.env.UPSTASH_REDIS_REST_URL?.trim() &&
        process.env.UPSTASH_REDIS_REST_TOKEN?.trim()
    );
  },
  get isRazorpayMock() {
    return (
      process.env.RAZORPAY_MOCK_MODE === "true" ||
      !process.env.RAZORPAY_KEY_ID?.trim() ||
      !process.env.RAZORPAY_KEY_SECRET?.trim()
    );
  },
};
