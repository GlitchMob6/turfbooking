import { describe, it, expect } from "vitest";
import { getDemoOtpForPhone } from "@/lib/env";
import { normalizeIndianPhone, usernameSchema } from "@/lib/validation";

describe("Input validation", () => {
  it("normalizes Indian mobile numbers cleanly to E.164", () => {
    expect(normalizeIndianPhone("9876543210")).toBe("+919876543210");
    expect(normalizeIndianPhone("+91 98765 43210")).toBe("+919876543210");
    expect(normalizeIndianPhone("919876543210")).toBe("+919876543210");
    expect(normalizeIndianPhone("09876543210")).toBe("+919876543210");
    expect(normalizeIndianPhone("1234567890")).toBeNull();
    expect(normalizeIndianPhone("98765")).toBeNull();
  });

  it("validates player display usernames", () => {
    expect(usernameSchema.safeParse("Virat").success).toBe(true);
    expect(usernameSchema.safeParse("Super Kings XI").success).toBe(true);
    expect(usernameSchema.safeParse("A").success).toBe(false);
    expect(usernameSchema.safeParse("<script>").success).toBe(false);
  });

  it("gates demo OTP strictly to matching phone outside Cashfree PRODUCTION", () => {
    const prevPhone = process.env.DEMO_OTP_PHONE;
    const prevCode = process.env.DEMO_OTP_CODE;
    const prevEnv = process.env.CASHFREE_ENV;
    try {
      process.env.DEMO_OTP_PHONE = "+919876543210";
      process.env.DEMO_OTP_CODE = "654321";
      process.env.CASHFREE_ENV = "SANDBOX";

      expect(getDemoOtpForPhone("+919876543210")).toBe("654321");
      expect(getDemoOtpForPhone("+919999999999")).toBeNull();

      process.env.CASHFREE_ENV = "PRODUCTION";
      expect(getDemoOtpForPhone("+919876543210")).toBeNull();
    } finally {
      process.env.DEMO_OTP_PHONE = prevPhone;
      process.env.DEMO_OTP_CODE = prevCode;
      process.env.CASHFREE_ENV = prevEnv;
    }
  });
});
