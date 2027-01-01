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
const DEV_JWT_SECRET = "dev-only-byt-jwt-secret-change-in-production-2026-xyz";
const DEV_QR_SECRET = "dev-only-byt-qr-signing-secret-change-in-prod-2026-xyz";

export type AppEnvironment = "development" | "staging" | "production";

export function getAppEnv(): AppEnvironment {
  const raw = (process.env.APP_ENV ?? "").trim().toLowerCase();
  if (raw === "production" || raw === "prod") return "production";
  if (raw === "staging" || raw === "stage") return "staging";
  return "development";
}

function mustFailClosedForSecrets(): boolean {
  return (
    getAppEnv() === "production" ||
    process.env.CASHFREE_ENV === "PRODUCTION" ||
    (isProd && Boolean(process.env.DATABASE_URL || process.env.CLOUDFLARE_BUILD === "1"))
  );
}

export function isLegacyRoutesEnabled(): boolean {
  const raw = (process.env.LEGACY_ROUTES_ENABLED ?? "").trim().toLowerCase();
  if (raw === "true" || raw === "1") return true;
  if (raw === "false" || raw === "0") return false;
  // Approved Decision #5: disabled by default in production.
  return getAppEnv() !== "production";
}

export function getJwtSecret(): string {
  const s = process.env.JWT_SECRET;
  if (s && s.length >= 32) return s;
  if (mustFailClosedForSecrets()) {
    throw new Error("JWT_SECRET must be set (>= 32 chars) in production.");
  }
  return DEV_JWT_SECRET;
}

export function getQrSigningSecret(): string {
  const s = process.env.QR_SIGNING_SECRET;
  if (s && s.length >= 24) return s;
  if (mustFailClosedForSecrets()) {
    throw new Error("QR_SIGNING_SECRET must be set (>= 24 chars) in production.");
  }
  return DEV_QR_SECRET;
}

export function getAuthSecret(): string {
  const s = process.env.AUTH_SECRET;
  if (s && s.length >= 24) return s;
  if (mustFailClosedForSecrets()) {
    throw new Error("AUTH_SECRET must be set (>= 24 chars) in production.");
  }
  return DEV_AUTH_SECRET;
}

export function getOtpPepper(): string {
  const s = process.env.OTP_PEPPER;
  if (s && s.length >= 24) return s;
  if (mustFailClosedForSecrets()) {
    throw new Error("OTP_PEPPER must be set (>= 24 chars) in production.");
  }
  return DEV_OTP_PEPPER;
}

export function getCronSecret(): string {
  const s = process.env.CRON_SECRET;
  if (s && s.length >= 16) return s;
  if (mustFailClosedForSecrets()) {
    throw new Error("CRON_SECRET must be set (>= 16 chars) in production.");
  }
  return DEV_CRON_SECRET;
}

/**
 * Validates that a strict production runtime has zero mock/demo flags and all
 * required secrets/services configured. Never returns secret values.
 */
export function assertProductionConfig(): void {
  if (getAppEnv() !== "production") return;
  const problems: string[] = [];
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    problems.push("JWT_SECRET (>=32 chars)");
  }
  if (!process.env.QR_SIGNING_SECRET || process.env.QR_SIGNING_SECRET.length < 24) {
    problems.push("QR_SIGNING_SECRET (>=24 chars)");
  }
  if (!process.env.AUTH_SECRET || process.env.AUTH_SECRET.length < 24) {
    problems.push("AUTH_SECRET (>=24 chars)");
  }
  if (!process.env.OTP_PEPPER || process.env.OTP_PEPPER.length < 24) {
    problems.push("OTP_PEPPER (>=24 chars)");
  }
  if (!process.env.CRON_SECRET || process.env.CRON_SECRET.length < 16) {
    problems.push("CRON_SECRET (>=16 chars)");
  }
  if ((process.env.SMS_PROVIDER ?? "mock") === "mock") {
    problems.push("SMS_PROVIDER (must not be 'mock')");
  }
  if (process.env.DEMO_OTP_PHONE || process.env.DEMO_OTP_CODE) {
    problems.push("DEMO_OTP_* (must be unset in production)");
  }
  if (process.env.CASHFREE_ENV !== "PRODUCTION") {
    problems.push("CASHFREE_ENV=PRODUCTION");
  }
  if (process.env.CASHFREE_MOCK_MODE === "true") {
    problems.push("CASHFREE_MOCK_MODE (must not be 'true')");
  }
  if (
    !process.env.UPSTASH_REDIS_REST_URL?.trim() ||
    !process.env.UPSTASH_REDIS_REST_TOKEN?.trim()
  ) {
    problems.push("UPSTASH_REDIS_REST_URL & UPSTASH_REDIS_REST_TOKEN");
  }
  if (problems.length > 0) {
    throw new Error(
      `Production config invalid. Missing/disallowed: ${problems.join(", ")}`
    );
  }
}

/**
 * Optional env-gated demo/reviewer OTP for sandbox/testing environments only.
 * Hard-disabled whenever APP_ENV=production or CASHFREE_ENV=PRODUCTION so
 * real-money production can never expose a fixed login code.
 */
export function getDemoOtpForPhone(phoneE164: string): string | null {
  if (getAppEnv() === "production" || process.env.CASHFREE_ENV === "PRODUCTION") {
    return null;
  }
  const demoPhone = (process.env.DEMO_OTP_PHONE ?? "").trim();
  const demoCode = (process.env.DEMO_OTP_CODE ?? "").trim();
  if (!demoPhone || !/^\d{6}$/.test(demoCode)) return null;
  return phoneE164 === demoPhone ? demoCode : null;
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
  get CASHFREE_APP_ID() {
    return (process.env.CASHFREE_APP_ID ?? "").trim();
  },
  get CASHFREE_SECRET_KEY() {
    return (process.env.CASHFREE_SECRET_KEY ?? "").trim();
  },
  get CASHFREE_WEBHOOK_SECRET() {
    return (process.env.CASHFREE_WEBHOOK_SECRET ?? process.env.CASHFREE_SECRET_KEY ?? "").trim();
  },
  get CASHFREE_ENV(): "SANDBOX" | "PRODUCTION" {
    return process.env.CASHFREE_ENV === "PRODUCTION" ? "PRODUCTION" : "SANDBOX";
  },
  get isCashfreeMock() {
    // Hard-block mock mode whenever APP_ENV=production OR CASHFREE_ENV=PRODUCTION,
    // regardless of missing or misconfigured Cashfree API keys/flags.
    if (getAppEnv() === "production" || process.env.CASHFREE_ENV === "PRODUCTION") {
      return false;
    }
    return (
      process.env.CASHFREE_MOCK_MODE === "true" ||
      !process.env.CASHFREE_APP_ID?.trim() ||
      !process.env.CASHFREE_SECRET_KEY?.trim()
    );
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
  get GOOGLE_CLIENT_ID() {
    return (
      process.env.GOOGLE_CLIENT_ID?.trim() ||
      process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID?.trim() ||
      ""
    );
  },
  get GOOGLE_ALLOWED_CLIENT_IDS(): string[] {
    const rawCsv = (process.env.GOOGLE_ALLOWED_CLIENT_IDS ?? "").trim();
    const list = rawCsv
      ? rawCsv.split(",").map((s) => s.trim()).filter(Boolean)
      : [];
    const primary =
      process.env.GOOGLE_CLIENT_ID?.trim() ||
      process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID?.trim() ||
      "";
    if (primary && !list.includes(primary)) {
      list.unshift(primary);
    }
    return list;
  },
  get isGoogleAuthEnabled() {
    return this.GOOGLE_ALLOWED_CLIENT_IDS.length > 0;
  },
  isProd,
  get APP_ENV(): AppEnvironment {
    return getAppEnv();
  },
  get isStrictProduction(): boolean {
    return getAppEnv() === "production" || process.env.CASHFREE_ENV === "PRODUCTION";
  },
  get useSecureCookies(): boolean {
    if (!isProd) return false;
    const appEnv = getAppEnv();
    if (appEnv === "production" || appEnv === "staging") return true;
    if (Boolean(process.env.DATABASE_URL?.trim())) return true;
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? "").trim().toLowerCase();
    return appUrl.startsWith("https://");
  },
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
