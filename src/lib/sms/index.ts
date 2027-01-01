import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

export interface SendOtpResult {
  delivered: boolean;
  provider: "mock" | "msg91" | "twilio";
  devCode?: string;
}

/**
 * Pluggable SMS OTP adapter supporting dev mock, MSG91 (India), and Twilio.
 */
export async function sendOtpSms(
  phoneE164: string,
  code: string
): Promise<SendOtpResult> {
  const provider = env.SMS_PROVIDER;

  if (provider === "msg91" && env.MSG91_AUTH_KEY && env.MSG91_TEMPLATE_ID) {
    const mobile = phoneE164.replace(/^\+/, "");
    const res = await fetch("https://control.msg91.com/api/v5/otp", {
      method: "POST",
      headers: {
        authkey: env.MSG91_AUTH_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        template_id: env.MSG91_TEMPLATE_ID,
        mobile,
        otp: code,
      }),
    });
    if (!res.ok) {
      throw new Error(`MSG91 OTP delivery failed (${res.status}).`);
    }
    return { delivered: true, provider: "msg91" };
  }

  if (
    provider === "twilio" &&
    env.TWILIO_ACCOUNT_SID &&
    env.TWILIO_AUTH_TOKEN &&
    env.TWILIO_FROM_NUMBER
  ) {
    const auth = Buffer.from(
      `${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`
    ).toString("base64");
    const body = new URLSearchParams({
      To: phoneE164,
      From: env.TWILIO_FROM_NUMBER,
      Body: `Your BookYourPlay verification OTP is ${code}. Valid for 5 minutes. Do not share.`,
    });
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${auth}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
      }
    );
    if (!res.ok) {
      throw new Error(`Twilio OTP delivery failed (${res.status}).`);
    }
    return { delivered: true, provider: "twilio" };
  }

  // Hard-block mock SMS delivery in strict production (never fall back silently)
  if (env.isStrictProduction) {
    throw new Error("Mock SMS provider is not permitted in production.");
  }

  // Redacted mock event — NEVER log raw phone numbers or OTP codes
  logger.info("sms_otp_mock_sent", { provider: "mock" });
  return {
    delivered: true,
    provider: "mock",
    // Expose devCode strictly in non-production local development (never staging/prod)
    ...(env.APP_ENV === "development" && !env.isProd ? { devCode: code } : {}),
  };
}
